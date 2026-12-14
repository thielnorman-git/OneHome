import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import type {
  DeviceCategory,
  FamilyProfile,
  IntegrationSettings,
  NetworkDevice,
  SpotifySettings,
} from '../shared/types.js';
import { preserveExistingSecrets, saveSettings } from './configStore.js';
import { getDataDir } from './dataDir.js';
import {
  SERVER_STARTED_AT,
  getRunningCommit,
  readHostWatcherStatus,
  runGitCmd,
  toShortCommit,
} from './systemUpdate.js';
import {
  normalizeProfile,
  sanitizeProfileForClient,
  saveHubData,
} from './hubStore.js';
import { logEvent } from './logger.js';
import {
  buildSpotifyAuthUrl,
  exchangeSpotifyCode,
  fetchSpotifyContextTracks,
  fetchSpotifyLibrary,
  getSpotifyPlaybackToken,
  resolveMediaUrlMetadata,
  searchAllMedia,
} from './spotify.js';
import {
  fetchYouTubeLibrary,
} from './youtube.js';
import {
  extractProxyOriginFromCookie,
  extractProxyOriginFromReferer,
  handleLanProxyRequest,
  handleLanProxyUpgrade,
} from './lanProxy.js';
import {
  canAccessCamera,
  captureCameraSnapshot,
  clearMotionSnapshots,
  getCameraMotionState,
  getCameraRecordingState,
  getCameraStreamStats,
  isAllowedFfmpegPath,
  listCameraRecordings,
  listMotionSnapshots,
  normalizeMotionConfig,
  resolveFfmpegBinary,
  resolveMotionSnapshotFilePath,
  resolveRecordingFilePath,
  shutdownAllCameraStreams,
  startCameraRecording,
  stopCameraRecording,
  streamCameraFmp4,
  streamCameraMjpeg,
  syncMotionDetectors,
  testCameraConnection,
} from './cameras.js';
import { isHomeAssistantConfigured } from './integrations.js';
import {
  buildGoogleOAuthUrl,
  createGoogleCalendarEvent,
  exchangeGoogleAuthCode,
  listGoogleAccountCalendars,
} from './googleCalendar.js';
import { syncAllCalendars } from './calendars.js';
import { buildWebUntisIcs } from './webuntis.js';
import { sendWakeOnLan } from './wol.js';
import { applyCleanupPurge, buildCleanupAudit } from './cleanup.js';
import { isHttpsEnabled, loadOrCreateHttpsCert } from './httpsCert.js';
import { createAuthRouter } from './routes/authRouter.js';
import { createShoppingSuggestionsRouter } from './routes/shoppingSuggestionsRouter.js';
import { createAdminSessionStore } from './adminSessions.js';
import { createProfileSessionStore } from './profileSessions.js';
import { createPinGuard } from './pinGuard.js';
import { createSmartHomeRouter } from './routes/smartHomeRouter.js';
import { createSettingsWeatherRouter } from './routes/settingsWeatherRouter.js';
import { createTransitRouter } from './routes/transitRouter.js';
import { createHubRouter } from './routes/hubRouter.js';
import { createRewardsRouter } from './routes/rewardsRouter.js';
import { createTodosRouter } from './routes/todosRouter.js';
import { createProfilesRouter } from './routes/profilesRouter.js';
import { createRecipesRouter } from './routes/recipesRouter.js';
import { createShoppingRouter } from './routes/shoppingRouter.js';
import {
  resolveEffectiveProfileModules,
  hasSelectedCamera,
} from '../shared/profilePermissions.js';
import {
  extractRequestSession,
  filterMediaPresetsForProfile,
  filterSnapshotForProfile,
  saveProfilesStore,
  getAdminCookieToken,
  getProfileSessionToken,
  type SessionAuth,
} from './profileStore.js';
import type { AppContext } from './context.js';
import { loadAppState } from './lib/appState.js';
import { getAdminAutoLogoutMinutes, hasAdminPassword, hashAdminPassword, isLegacyAdminPasswordHash, verifyAdminPassword } from './lib/adminPassword.js';
import { isIpInCidr, parseCidr } from './discovery.js';
import { createAutomationRunner } from './lib/automationRunner.js';
import { createBringSync } from './lib/bringSync.js';
import { createDeviceTracking } from './lib/deviceTracking.js';
import { createEntityActions } from './lib/entityActions.js';
import { escapeHtml, safeJsonForScript } from './lib/html.js';
import { createHueLiveMonitor } from './lib/hueLiveMonitor.js';
import { createLiveRefresh } from './lib/liveRefresh.js';
import { createProfilePin } from './lib/profilePin.js';
import { createRewardsAward } from './lib/rewardsAward.js';
import { sanitizeSettingsForClient } from './lib/settingsSanitize.js';
import { applyTrustedFlags, computeStats, getDeviceOverrideKey } from './lib/snapshotStats.js';
import { createSseHub, type SseClientEntry } from './lib/sse.js';
import { createProfileSessionRenewal } from './middleware/profileSessionRenewal.js';
import { createSessionGuards, isStrictAdminSession } from './middleware/sessionGuards.js';

const PORT = Number(process.env.PORT) || 3100;
const HTTPS_ENABLED = isHttpsEnabled();
const app = express();
// Profile photos bring their own larger parser; the global 1 MB limit would reject them first
const PROFILE_MEDIA_UPLOAD = /^\/api\/profiles\/[^/]+\/(avatar|background)\/?$/i;
const defaultJsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && PROFILE_MEDIA_UPLOAD.test(req.path)) next();
  else defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

const state = await loadAppState();
const adminSessions = createAdminSessionStore(() => getAdminAutoLogoutMinutes(state.settings));
function isValidAdminToken(token: string): boolean {
  return adminSessions.isValid(token);
}

const profileSessions = createProfileSessionStore(path.join(getDataDir(), 'profile-sessions.json'));
const pinGuard = createPinGuard();
const sessionAuth: SessionAuth = {
  isValidAdminToken,
  getProfileIdForToken: (token) => profileSessions.resolve(token),
};
const ctx: AppContext = {
  state,
  httpsEnabled: HTTPS_ENABLED,
  adminSessions,
  profileSessions,
  pinGuard,
  sessionAuth,
};

// Services in dependency order: each one only needs the ones above it
const { sseClients, broadcastSnapshot, broadcastHubChanged } = createSseHub(ctx);
const { refreshHueLightsLive, scheduleHueLiveRefresh, stopHueLiveMonitor, syncHueLiveMonitor } =
  createHueLiveMonitor(ctx, { sseClients, broadcastSnapshot });
const { performEntityActionOnSnapshot } = createEntityActions(ctx, { broadcastSnapshot, scheduleHueLiveRefresh });
const { runAutomationPass } = createAutomationRunner(ctx, { broadcastSnapshot, performEntityActionOnSnapshot });
const { mergeAndTrackDevices } = createDeviceTracking(ctx);
const { rescheduleAutoScan, persistRefreshedCalendarTokens, performFullRefresh } = createLiveRefresh(ctx, {
  broadcastSnapshot,
  runAutomationPass,
  mergeAndTrackDevices,
});
const {
  persistBringAuthIfChanged,
  withBringSession,
  reportBringSyncOutcome,
  isBringConfiguredForAutoSync,
  runBringAutoReconcile,
  withBringViewList,
  addApprovedItemToHouseholdList,
  startBringAutoSyncTimers,
} = createBringSync(ctx);
const { endSessionsAfterPinChange, checkProfilePin } = createProfilePin(ctx);
const { awardCompletedTask } = createRewardsAward(ctx);
const {
  requireSmartHomeAccess,
  requireShoppingEditor,
  requireBringViewer,
  requireInventoryAccess,
  requireInventoryWrite,
  requireAdminProfile,
  canUseLanProxy,
  extractCameraAuthCtx,
} = createSessionGuards(ctx);

app.use(createProfileSessionRenewal(ctx));

// Resolve once at startup, before a later `git pull` can move HEAD under the running process
void getRunningCommit();

app.get('/api/health', async (_req, res) => {
  res.json({
    ok: true,
    mode: state.snapshot.mode,
    scanning: state.scanProgress.running,
    commit: await getRunningCommit(),
  });
});

// Polled while an update runs. Unlike update-status it never contacts GitHub, and it works without
// a session because admin sessions do not survive the restart.
app.get('/api/system/update-progress', async (req, res) => {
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

app.get('/api/system/update-status', async (req, res) => {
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

app.post('/api/system/update', async (req, res) => {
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

app.get('/api/events', (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  const clientEntry: SseClientEntry = {
    res,
    profileToken: session.profile ? getProfileSessionToken(req) : '',
    adminToken: session.isAdmin ? getAdminCookieToken(req) : '',
  };
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const initialFiltered = filterSnapshotForProfile(state.snapshot, session.profile, session.isAdmin);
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

app.get('/api/snapshot', (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  res.json(filterSnapshotForProfile(state.snapshot, session.profile, session.isAdmin));
});

app.post('/api/scan', (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  void performFullRefresh();
  res.json({ started: true, scan: state.scanProgress });
});

app.post('/api/calendars/events', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const allowed =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
  if (!allowed) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admin oder Eltern dürfen Termine in Google Calendar erstellen.',
    });
    return;
  }

  const body = (req.body ?? {}) as {
    sourceId?: string;
    title?: string;
    start?: string;
    end?: string;
    allDay?: boolean;
    description?: string;
    location?: string;
  };

  const sourceId = String(body.sourceId ?? '').trim();
  const title = String(body.title ?? '').trim();
  const start = String(body.start ?? '').trim();
  const end = String(body.end ?? '').trim();

  if (!sourceId) {
    res.status(400).json({ ok: false, error: 'Bitte einen Ziel-Kalender auswählen.' });
    return;
  }
  if (!title) {
    res.status(400).json({ ok: false, error: 'Bitte einen Termin-Titel eingeben.' });
    return;
  }
  if (!start || !end) {
    res.status(400).json({ ok: false, error: 'Start- und Endzeitpunkt sind erforderlich.' });
    return;
  }

  const targetSource = state.settings.calendars.find(
    (c) => c.id === sourceId && c.enabled && c.type === 'google_oauth' && Boolean(c.googleCalendarId?.trim())
  );
  if (!targetSource) {
    res.status(404).json({
      ok: false,
      error: 'Aktive Google-OAuth-Kalenderquelle wurde nicht gefunden.',
    });
    return;
  }

  const created = await createGoogleCalendarEvent(targetSource, {
    title,
    start,
    end,
    allDay: Boolean(body.allDay),
    description: body.description,
    location: body.location,
  });

  if (created.updatedSourcePatch) {
    await persistRefreshedCalendarTokens([{ ...targetSource, ...created.updatedSourcePatch }]);
  }

  if (!created.ok) {
    res.status(created.insufficientScope ? 403 : 400).json({
      ok: false,
      insufficientScope: created.insufficientScope,
      needsReconnect: created.needsReconnect,
      error: created.error || 'Termin konnte nicht erstellt werden.',
    });
    return;
  }

  const cal = await syncAllCalendars(state.settings.calendars);
  await persistRefreshedCalendarTokens(cal.updatedSources);
  const nextBase = {
    ...state.snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  logEvent('info', 'calendars', `Created Google Calendar event "${title}" in "${targetSource.name}"`);
  res.status(201).json({
    ok: true,
    event: created.event,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
  });
});

// Direct Google / iCal Calendar Source CRUD (Admin & Parent) with profile assignment + creator stamping
app.post('/api/calendars/sources', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const allowed =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
  if (!allowed) {
    res.status(403).json({ ok: false, error: 'Forbidden: only Admin or Parent may add calendars.' });
    return;
  }

  const body = (req.body ?? {}) as {
    name?: string;
    googleCalendarId?: string;
    url?: string;
    color?: string;
    enabled?: boolean;
    visible?: boolean;
    assignProfileIds?: string[];
  };
  const name = String(body.name ?? '').trim();
  const googleCalendarId = String(body.googleCalendarId ?? '').trim();
  let url = String(body.url ?? '').trim();
  if (!name) {
    res.status(400).json({ ok: false, error: 'Calendar name is required.' });
    return;
  }
  if (!url && googleCalendarId) {
    url = `https://calendar.google.com/calendar/ical/${encodeURIComponent(googleCalendarId)}/public/basic.ics`;
  }
  if (!url && !googleCalendarId) {
    res.status(400).json({ ok: false, error: 'Google Calendar ID or .ics URL is required.' });
    return;
  }

  const id = `gcal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const newSource: import('../shared/types.js').CalendarSource = {
    id,
    name,
    type: 'google_ics',
    enabled: body.enabled !== false,
    visible: body.visible !== false,
    hidden: body.visible === false,
    color: typeof body.color === 'string' && body.color.startsWith('#') ? body.color : '#06b6d4',
    ...(googleCalendarId ? { googleCalendarId } : {}),
    ...(url ? { url } : {}),
    createdByProfileId: session.profile?.id ?? (session.isAdmin ? 'admin' : undefined),
    createdByName:
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined),
  };

  state.settings = await saveSettings({
    ...state.settings,
    calendars: [...(state.settings.calendars ?? []), newSource],
  });

  if (Array.isArray(body.assignProfileIds) && body.assignProfileIds.length > 0) {
    const assignSet = new Set(body.assignProfileIds);
    const updatedProfiles = profiles.map((p) =>
      assignSet.has(p.id)
        ? { ...p, assignedCalendarIds: Array.from(new Set([...(p.assignedCalendarIds ?? []), id])) }
        : p
    );
    const persisted = await saveProfilesStore(updatedProfiles);
    state.hub = await saveHubData({ ...state.hub, familyProfiles: persisted });
  }

  const cal = await syncAllCalendars(state.settings.calendars);
  const nextBase = {
    ...state.snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  res.status(201).json({
    ok: true,
    source: newSource,
    sources: state.settings.calendars,
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/calendars/sources/:id', async (req, res) => {
  const { id } = req.params;
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const allowed =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
  if (!allowed) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }

  const existingSources = state.settings.calendars ?? [];
  state.settings = await saveSettings({
    ...state.settings,
    calendars: existingSources.filter((s) => s.id !== id),
  });

  const updatedProfiles = profiles.map((p) => ({
    ...p,
    assignedCalendarIds: (p.assignedCalendarIds ?? []).filter((cid) => cid !== id),
  }));
  const persisted = await saveProfilesStore(updatedProfiles);
  state.hub = await saveHubData({ ...state.hub, familyProfiles: persisted });

  const cal = await syncAllCalendars(state.settings.calendars);
  const nextBase = {
    ...state.snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  res.json({
    ok: true,
    sources: state.settings.calendars,
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.post('/api/calendars/sync', async (_req, res) => {
  const cal = await syncAllCalendars(state.settings.calendars);
  await persistRefreshedCalendarTokens(cal.updatedSources);
  const nextBase = {
    ...state.snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();
  await runAutomationPass();
  res.json({
    ok: true,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  });
});

app.get('/api/webuntis/:sourceId/export.ics', (req, res) => {
  const { sourceId } = req.params;
  const untisSources = state.settings.calendars.filter((s) => s.type === 'webuntis' && s.enabled);

  if (sourceId === 'all') {
    const enabledIds = new Set(untisSources.map((s) => s.id));
    const events = state.snapshot.calendarEvents.filter(
      (e) => e.sourceType === 'webuntis' && enabledIds.has(e.sourceId)
    );
    const allExtras = (state.snapshot.webUntisData ?? []).filter((x) => enabledIds.has(x.sourceId));
    const mergedExtras = {
      sourceId: 'all',
      sourceName: 'OneHome WebUntis',
      syncedAt: new Date().toISOString(),
      rangeStart: allExtras[0]?.rangeStart ?? '',
      rangeEnd: allExtras[0]?.rangeEnd ?? '',
      homeworks: allExtras.flatMap((x) => x.homeworks),
      exams: allExtras.flatMap((x) => x.exams),
      messages: allExtras.flatMap((x) => x.messages),
      absences: allExtras.flatMap((x) => x.absences),
      classbookEntries: allExtras.flatMap((x) => x.classbookEntries),
      capabilities: {
        homeworks: 'ok' as const,
        exams: 'ok' as const,
        messages: 'ok' as const,
        absences: 'ok' as const,
        classbook: 'ok' as const,
      },
    };
    const ics = buildWebUntisIcs('OneHome Stundenpläne', events, mergedExtras);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="onehome-webuntis.ics"');
    res.send(ics);
    return;
  }

  const src = untisSources.find((s) => s.id === sourceId);
  if (!src) {
    res.status(404).json({ ok: false, error: 'WebUntis source not found' });
    return;
  }
  const events = state.snapshot.calendarEvents.filter((e) => e.sourceId === src.id);
  const extras = (state.snapshot.webUntisData ?? []).find((x) => x.sourceId === src.id);
  const safeName = src.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'webuntis';
  const ics = buildWebUntisIcs(src.name, events, extras);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}.ics"`);
  res.send(ics);
});

// Smart Home, Hue, Bosch & Automations routes mounted via server/routes/smartHomeRouter.ts
app.use(
  createSmartHomeRouter({
    getSettings: () => state.settings,
    saveSettings: async (next) => {
      state.settings = await saveSettings(next);
      return state.settings;
    },
    getSnapshot: () => state.snapshot,
    getProfiles: () => state.hub.familyProfiles ?? [],
    sessionAuth,
    requireAdminProfile,
    requireSmartHomeAccess,
    performEntityActionOnSnapshot,
    scheduleHueLiveRefresh,
    refreshHueLightsLive,
    syncHueLiveMonitor,
    performFullRefresh,
    runAutomationPass,
  })
);

app.post('/api/devices/:id/wol', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const device = state.snapshot.devices.find((d) => d.id === req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: 'Device not found' });
    return;
  }
  if (!device.mac) {
    res.status(400).json({ ok: false, error: 'Device has no known MAC address' });
    return;
  }
  try {
    await sendWakeOnLan(device.mac, device.ip);
    res.json({ ok: true, mac: device.mac });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'WoL failed' });
  }
});

app.post('/api/devices/:id/trust', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const device = state.snapshot.devices.find((d) => d.id === req.params.id);
  if (!device || !device.mac) {
    res.status(404).json({ ok: false, error: 'Device or MAC not found' });
    return;
  }
  const macUpper = device.mac.toUpperCase();
  const exists = state.settings.trustedMacs.some((m) => m.toUpperCase() === macUpper);
  const trustedMacs = exists
    ? state.settings.trustedMacs.filter((m) => m.toUpperCase() !== macUpper)
    : [...state.settings.trustedMacs, macUpper];

  state.settings = await saveSettings({ ...state.settings, trustedMacs });
  const updatedDevices = applyTrustedFlags(state.snapshot.devices, state.settings);
  const nextBase = { ...state.snapshot, devices: updatedDevices };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();
  res.json({ ok: true, trusted: !exists, snapshot: state.snapshot });
});

const VALID_DEVICE_CATEGORIES = new Set<DeviceCategory>([
  'router',
  'switch_ap',
  'server_nas',
  'smarthome',
  'computer',
  'mobile',
  'media',
  'printer',
  'iot',
  'system',
  'unknown',
]);

app.patch('/api/devices/:id', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const device = state.snapshot.devices.find((d) => d.id === req.params.id);
  if (!device) {
    res.status(404).json({ ok: false, error: 'Device not found' });
    return;
  }
  const { category, customName, reset } = (req.body ?? {}) as {
    category?: DeviceCategory;
    customName?: string;
    reset?: boolean;
  };
  if (category !== undefined && !VALID_DEVICE_CATEGORIES.has(category)) {
    res.status(400).json({ ok: false, error: 'Invalid device category' });
    return;
  }

  const key = getDeviceOverrideKey(device);
  const nextOverrides = { ...(state.settings.deviceOverrides ?? {}) };
  if (reset) {
    delete nextOverrides[key];
    delete nextOverrides[device.ip];
  } else {
    const prev = nextOverrides[key] ?? {};
    nextOverrides[key] = {
      category: category ?? prev.category ?? device.category,
      customName:
        customName !== undefined
          ? customName.trim() || undefined
          : prev.customName,
    };
  }

  state.settings = await saveSettings({ ...state.settings, deviceOverrides: nextOverrides });
  const updatedDevices = applyTrustedFlags(state.snapshot.devices, state.settings);
  const nextBase = { ...state.snapshot, devices: updatedDevices };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();
  logEvent('info', 'devices', `Updated device "${device.hostname || device.ip}" (${category ?? 'unchanged'})`);
  res.json({
    ok: true,
    device: updatedDevices.find((d) => d.id === device.id),
    snapshot: state.snapshot,
  });
});

// ── Google Calendar OAuth Setup Agent Endpoints ──────────────────────────────
const pendingGoogleOAuth = new Map<
  string,
  { clientId: string; clientSecret?: string; redirectUri: string; createdAt: number }
>();

app.post('/api/google/auth-url', (req, res) => {
  const { clientId, clientSecret, redirectUri } = req.body as {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  };
  if (!clientId?.trim() || !redirectUri?.trim()) {
    res.status(400).json({ ok: false, error: 'Google OAuth Client ID and Redirect URI are required.' });
    return;
  }
  const oauthState = `np_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  pendingGoogleOAuth.set(oauthState, {
    clientId: clientId.trim(),
    clientSecret: clientSecret?.trim(),
    redirectUri: redirectUri.trim(),
    createdAt: Date.now(),
  });
  // Purge stale entries older than 15 minutes
  for (const [k, v] of pendingGoogleOAuth.entries()) {
    if (Date.now() - v.createdAt > 15 * 60 * 1000) pendingGoogleOAuth.delete(k);
  }
  const authUrl = buildGoogleOAuthUrl({
    clientId: clientId.trim(),
    redirectUri: redirectUri.trim(),
    state: oauthState,
  });
  res.json({ ok: true, authUrl, state: oauthState });
});

app.get('/api/google/oauth/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const oauthState = typeof req.query.state === 'string' ? req.query.state : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  const renderPopupResult = (payload: Record<string, unknown>) => {
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const json = safeJsonForScript({ type: 'np-google-oauth', nonce, ...payload });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Google Calendar Connected' : 'Authorization Failed'}</h3>
      <p>${payload.ok ? 'You can close this window and return to OneHome.' : escapeHtml(payload.error || 'Error')}</p>
      <script>
        (function() {
          var msg = ${json};
          try {
            localStorage.setItem('np_google_oauth_result', JSON.stringify(msg));
          } catch (e) {}
          try {
            if (window.opener) {
              window.opener.postMessage(msg, window.location.origin);
            }
          } catch (e) {}
          setTimeout(function() { window.close(); }, 900);
        })();
      </script>
    </body></html>`);
  };

  if (errParam) {
    const friendlyError =
      errParam === 'access_denied'
        ? 'Google Error 403 (access_denied): Your Google Cloud OAuth app is in "Testing" mode. Open Google Cloud Console → APIs & Services → OAuth consent screen → Audience / Test users → "+ Add users", add your Gmail address, and sign in again (or use the Secret iCal .ics tab).'
        : errParam;
    renderPopupResult({ ok: false, error: friendlyError });
    return;
  }

  const pending = pendingGoogleOAuth.get(oauthState);
  pendingGoogleOAuth.delete(oauthState);
  if (!pending || !code) {
    renderPopupResult({ ok: false, error: 'Missing or expired OAuth state/code.' });
    return;
  }

  const exchanged = await exchangeGoogleAuthCode({
    code,
    clientId: pending.clientId,
    clientSecret: pending.clientSecret,
    redirectUri: pending.redirectUri,
  });
  renderPopupResult({
    ...exchanged,
    clientId: pending.clientId,
  });
});

app.post('/api/google/calendars/list', async (req, res) => {
  const { accessToken } = (req.body ?? {}) as { accessToken?: string };
  const result = await listGoogleAccountCalendars(accessToken ?? '');
  res.json(result);
});

app.use(
  createSettingsWeatherRouter({
    getSettings: () => state.settings,
    getProfiles: () => state.hub.familyProfiles ?? [],
    sessionAuth,
    sanitizeSettingsForClient,
    requireAdminProfile,
    saveOverviewLayout: async (profileKey, layout) => {
      state.settings = await saveSettings({
        ...state.settings,
        dashboardPrefs: {
          ...state.settings.dashboardPrefs,
          overviewOrder:
            profileKey === '__family__' && layout.order.length > 0
              ? layout.order
              : state.settings.dashboardPrefs.overviewOrder,
          profileOverviewLayouts: {
            ...(state.settings.dashboardPrefs.profileOverviewLayouts ?? {}),
            [profileKey]: layout,
          },
        },
      });
      return state.settings.dashboardPrefs.profileOverviewLayouts?.[profileKey] ?? layout;
    },
  })
);

// ── Household & profile routes (server/routes/) ─────────────────────────────
app.use(createHubRouter(ctx, { broadcastHubChanged }));
app.use(createRewardsRouter(ctx));
app.use(createTodosRouter(ctx, { broadcastHubChanged, awardCompletedTask }));
app.use(createProfilesRouter(ctx, { requireAdminProfile, endSessionsAfterPinChange, checkProfilePin }));
app.use(createRecipesRouter(ctx));
app.use(
  createShoppingRouter(ctx, {
    persistBringAuthIfChanged,
    withBringSession,
    reportBringSyncOutcome,
    isBringConfiguredForAutoSync,
    runBringAutoReconcile,
    withBringViewList,
    requireAdminProfile,
    requireShoppingEditor,
    requireBringViewer,
    requireInventoryAccess,
    requireInventoryWrite,
  })
);

// ── Children's shopping suggestions ──────────────────────────────────────────
app.use(
  createShoppingSuggestionsRouter({
    getProfiles: () => state.hub.familyProfiles ?? [],
    sessionAuth,
    addToHouseholdList: addApprovedItemToHouseholdList,
    notifyChanged: broadcastHubChanged,
  })
);

// Auth, Session & Admin Logs routes mounted via server/routes/authRouter.ts
app.use(
  createAuthRouter({
    getSettings: () => state.settings,
    saveSettings: async (next) => {
      state.settings = await saveSettings(next);
      return state.settings;
    },
    getProfiles: () => state.hub.familyProfiles ?? [],
    isHttps: (req) => HTTPS_ENABLED || req.secure,
    hasAdminPassword: () => hasAdminPassword(state.settings),
    verifyAdminPassword: (password) => verifyAdminPassword(state.settings, password),
    hashAdminPassword,
    isLegacyAdminPasswordHash,
    getAdminAutoLogoutMinutes: () => getAdminAutoLogoutMinutes(state.settings),
    adminSessions,
    profileSessions,
    pinGuard,
    checkProfilePin,
    requireAdminProfile,
  })
);

// ── Spotify OAuth & Unified Media Search (Central App Creds + Strictly Isolated Per-Profile User Tokens) ──
const pendingSpotifyOAuth = new Map<
  string,
  { profileId?: string; clientId: string; clientSecret: string; redirectUri: string; createdAt: number }
>();

function resolveSpotifyConfigForRequest(req: express.Request): {
  profile: FamilyProfile | null;
  config: SpotifySettings;
  appConfigured: boolean;
  hasUserTokens: boolean;
} {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  // Strictly resolve ONLY from the authenticated/active session profile (never fall back to admin/default/other profile!)
  const profile = session.profile;

  // App credentials (clientId / clientSecret) are ALWAYS read from central system settings
  const centralClientId = (state.settings.spotify.clientId || '').trim();
  const centralClientSecret = (state.settings.spotify.clientSecret || '').trim();
  const appConfigured = Boolean(centralClientId && centralClientSecret);

  if (!profile) {
    return {
      profile: null,
      config: { enabled: false, clientId: '', clientSecret: '' },
      appConfigured,
      hasUserTokens: false,
    };
  }

  // User OAuth tokens are STRICTLY isolated per profile (never shared across profiles or from global settings!)
  const ps = profile.personalSettings ?? {};
  const hasUserTokens = Boolean(ps.spotifyAccessToken?.trim() || ps.spotifyRefreshToken?.trim());
  const config: SpotifySettings = {
    enabled: appConfigured,
    clientId: centralClientId,
    clientSecret: centralClientSecret,
    accessToken: ps.spotifyAccessToken,
    refreshToken: ps.spotifyRefreshToken,
    tokenExpiry: ps.spotifyTokenExpiry,
    displayName: ps.spotifyDisplayName || profile.displayName,
  };
  return { profile, config, appConfigured, hasUserTokens };
}

async function persistSpotifyForProfile(
  profileId: string,
  patch: {
    spotifyClientId?: string;
    spotifyClientSecret?: string;
    spotifyAccessToken?: string | undefined;
    spotifyRefreshToken?: string | undefined;
    spotifyTokenExpiry?: number | undefined;
    spotifyDisplayName?: string | undefined;
    spotifyScopes?: string | undefined;
    spotifyConnected?: boolean;
  }
): Promise<FamilyProfile | null> {
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === profileId);
  if (!target) return null;

  const updated = normalizeProfile({
    ...target,
    personalSettings: {
      ...(target.personalSettings ?? {}),
      ...patch,
    },
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === profileId ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });
  return updated;
}

app.post('/api/spotify/auth-url', (req, res) => {
  const body = (req.body ?? {}) as {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  };
  const resolved = resolveSpotifyConfigForRequest(req);
  const clientId = (body.clientId || resolved.config.clientId || '').trim();
  const clientSecret = (body.clientSecret || resolved.config.clientSecret || '').trim();
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
  const activeProto = forwardedProto || (HTTPS_ENABLED || req.secure ? 'https' : 'http');
  const activeHost = req.headers.host || `localhost:${PORT}`;
  const resolvedRedirectUri = (body.redirectUri?.trim() || `${activeProto}://${activeHost}/api/spotify/callback`);

  if (!clientId || !clientSecret || !resolvedRedirectUri) {
    res.status(400).json({
      ok: false,
      error: 'Spotify Client ID und Client Secret müssen zuerst vom Admin in den System-Einstellungen hinterlegt werden.',
    });
    return;
  }
  if (!resolved.profile) {
    res.status(400).json({
      ok: false,
      error: 'Bitte wähle zuerst ein Benutzerprofil aus.',
    });
    return;
  }
  const oauthState = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  pendingSpotifyOAuth.set(oauthState, {
    profileId: resolved.profile?.id,
    clientId,
    clientSecret,
    redirectUri: resolvedRedirectUri,
    createdAt: Date.now(),
  });
  const authUrl = buildSpotifyAuthUrl({
    clientId,
    redirectUri: resolvedRedirectUri,
    state: oauthState,
    showDialog: true,
  });
  res.json({ ok: true, authUrl, state: oauthState, redirectUri: resolvedRedirectUri });
});

app.get(['/api/spotify/callback', '/api/spotify/oauth/callback'], async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const oauthState = typeof req.query.state === 'string' ? req.query.state : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  const renderPopup = (payload: Record<string, unknown>) => {
    const json = safeJsonForScript({ type: 'np-spotify-oauth', ...payload });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Spotify-Bibliothek freigegeben' : 'Spotify-Autorisierung fehlgeschlagen'}</h3>
      <p>${payload.ok ? 'Du kannst dieses Fenster schließen oder wirst automatisch zurückgeleitet.' : escapeHtml(payload.error || 'Error')}</p>
      <script>
        if (window.opener) {
          window.opener.postMessage(${json}, window.location.origin);
          setTimeout(() => window.close(), 700);
        } else {
          setTimeout(() => { window.location.href = '/?tab=media'; }, 900);
        }
      </script>
    </body></html>`);
  };

  if (errParam) {
    renderPopup({ ok: false, error: errParam });
    return;
  }
  const pending = pendingSpotifyOAuth.get(oauthState);
  pendingSpotifyOAuth.delete(oauthState);
  if (!pending || !code) {
    renderPopup({ ok: false, error: 'Missing or expired Spotify OAuth state/code.' });
    return;
  }

  const exchanged = await exchangeSpotifyCode({
    code,
    clientId: pending.clientId,
    clientSecret: pending.clientSecret,
    redirectUri: pending.redirectUri,
  });

  if (exchanged.ok && exchanged.accessToken && pending.profileId) {
    const existingProfile = (state.hub.familyProfiles ?? []).find(
      (p) => p.id === pending.profileId
    );
    await persistSpotifyForProfile(pending.profileId, {
      spotifyAccessToken: exchanged.accessToken,
      spotifyRefreshToken:
        exchanged.refreshToken ?? existingProfile?.personalSettings?.spotifyRefreshToken,
      spotifyTokenExpiry: exchanged.tokenExpiry,
      spotifyDisplayName: exchanged.displayName ?? existingProfile?.displayName,
      spotifyScopes: exchanged.scope,
      spotifyConnected: true,
    });
    logEvent(
      'info',
      'spotify',
      `Linked Spotify library (${exchanged.displayName ?? 'user'}) for profile ${existingProfile?.displayName ?? pending.profileId}`
    );
  }

  renderPopup({
    ok: exchanged.ok,
    displayName: exchanged.displayName,
    profileId: pending.profileId,
    ...(exchanged.error ? { error: exchanged.error } : {}),
  });
});

app.get('/api/spotify/library', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { profile, config, appConfigured, hasUserTokens } = resolveSpotifyConfigForRequest(req);
  if (!profile) {
    res.json({ ok: true, connected: false, configured: false, sections: [], items: [] });
    return;
  }
  const ps = profile.personalSettings ?? {};
  const profileMarkedConnected = Boolean(ps.spotifyConnected);

  // Strictly isolated per profile: if THIS profile has no own OAuth tokens, return empty library & connected: false
  if (!hasUserTokens) {
    res.json({
      ok: true,
      connected: false,
      configured: Boolean(appConfigured),
      needsUserAuth: true,
      sections: [],
      items: [],
    });
    return;
  }

  const { response, refreshed } = await fetchSpotifyLibrary(config);
  if (refreshed) {
    await persistSpotifyForProfile(profile.id, {
      spotifyAccessToken: refreshed.accessToken ?? config.accessToken,
      spotifyRefreshToken: refreshed.refreshToken ?? config.refreshToken,
      spotifyTokenExpiry: refreshed.tokenExpiry ?? config.tokenExpiry,
      spotifyDisplayName: config.displayName,
      spotifyConnected: true,
    });
  }
  const effectiveConnected = Boolean(response.connected || profileMarkedConnected);
  const errorMessage = response.errorMessage || response.error;
  res.json({
    ...response,
    connected: effectiveConnected,
    configured: Boolean(appConfigured || effectiveConnected),
    needsUserAuth: Boolean(response.needsUserAuth),
    ...(errorMessage ? { errorMessage } : {}),
    accountName:
      response.accountName ||
      ps.spotifyDisplayName ||
      (effectiveConnected ? profile.displayName : undefined),
  });
});

app.get('/api/spotify/token', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { profile, config, hasUserTokens } = resolveSpotifyConfigForRequest(req);
  if (!profile || !hasUserTokens) {
    res.json({ ok: true, connected: false });
    return;
  }
  const result = await getSpotifyPlaybackToken(config);
  if (result.refreshed) {
    await persistSpotifyForProfile(profile.id, {
      spotifyAccessToken: result.refreshed.accessToken ?? config.accessToken,
      spotifyRefreshToken: config.refreshToken,
      spotifyTokenExpiry: result.refreshed.tokenExpiry ?? config.tokenExpiry,
      spotifyDisplayName: config.displayName,
      spotifyConnected: true,
    });
  }
  res.json({
    ok: true,
    connected: result.connected,
    accessToken: result.accessToken,
    accountName: result.accountName || (result.connected ? profile.displayName : undefined),
  });
});

app.get('/api/spotify/context', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const uri = typeof req.query.uri === 'string' ? req.query.uri.trim() : '';
  if (!uri) {
    res.status(400).json({ ok: false, tracks: [], error: 'Missing Spotify URI.' });
    return;
  }
  const { profile, config, hasUserTokens } = resolveSpotifyConfigForRequest(req);
  if (!profile || !hasUserTokens) {
    res.json({ ok: false, tracks: [], error: 'Spotify-Freigabe im Profil erforderlich.' });
    return;
  }
  const { response, refreshed } = await fetchSpotifyContextTracks(config, uri);
  if (refreshed) {
    await persistSpotifyForProfile(profile.id, {
      spotifyAccessToken: refreshed.accessToken ?? config.accessToken,
      spotifyRefreshToken: refreshed.refreshToken ?? config.refreshToken,
      spotifyTokenExpiry: refreshed.tokenExpiry ?? config.tokenExpiry,
      spotifyDisplayName: config.displayName,
      spotifyConnected: true,
    });
  }
  res.json(response);
});

app.post('/api/spotify/disconnect', async (req, res) => {
  const { profile } = resolveSpotifyConfigForRequest(req);
  if (profile) {
    await persistSpotifyForProfile(profile.id, {
      spotifyAccessToken: undefined,
      spotifyRefreshToken: undefined,
      spotifyTokenExpiry: undefined,
      spotifyDisplayName: undefined,
      spotifyScopes: undefined,
      spotifyConnected: false,
    });
  }
  res.json({ ok: true });
});

app.post('/api/youtube/disconnect', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  state.settings = await saveSettings({
    ...state.settings,
    youtube: {
      ...state.settings.youtube,
      accessToken: undefined,
      refreshToken: undefined,
      tokenExpiry: undefined,
      channelTitle: undefined,
    },
  });
  res.json({ ok: true });
});

// ── YouTube Personal Library ──────────────────────────────────────────────────
app.get('/api/youtube/library', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { response, refreshed } = await fetchYouTubeLibrary(state.settings.youtube);
  if (refreshed) {
    state.settings = await saveSettings({
      ...state.settings,
      youtube: { ...state.settings.youtube, ...refreshed },
    });
  }
  res.json(response);
});

app.get('/api/media/search', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const srcRaw = typeof req.query.source === 'string' ? req.query.source : 'all';
  const source = ['all', 'radio', 'spotify', 'youtube'].includes(srcRaw)
    ? (srcRaw as 'all' | 'radio' | 'spotify' | 'youtube')
    : 'all';
  const { profile, config, appConfigured, hasUserTokens } = resolveSpotifyConfigForRequest(req);
  const isolatedPresets = filterMediaPresetsForProfile(state.hub.mediaPresets, profile);
  const spotifySearchCfg: SpotifySettings = hasUserTokens
    ? config
    : {
        enabled: appConfigured,
        clientId: state.settings.spotify.clientId,
        clientSecret: state.settings.spotify.clientSecret,
      };
  const out = await searchAllMedia({
    query: q,
    source,
    spotify: spotifySearchCfg,
    youtube: state.settings.youtube,
    savedPresets: isolatedPresets,
  });
  res.json(out);
});

app.post('/api/media/resolve', async (req, res) => {
  const { url } = (req.body ?? {}) as { url?: string };
  const meta = await resolveMediaUrlMetadata(url ?? '');
  res.json(meta);
});

app.put('/api/settings', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const rawBody = (req.body ?? {}) as IntegrationSettings & {
    clearSecrets?: string[];
    configuredSecrets?: unknown;
  };
  const clearSecrets = Array.isArray(rawBody.clearSecrets) ? rawBody.clearSecrets : undefined;
  const { clearSecrets: _cs, configuredSecrets: _cf, ...body } = rawBody;
  const merged: IntegrationSettings = {
    ...state.settings,
    ...body,
    homeAssistant: { ...state.settings.homeAssistant, ...body.homeAssistant },
    hue: { ...state.settings.hue, ...body.hue },
    boschSmartHome: { ...state.settings.boschSmartHome, ...body.boschSmartHome },
    fritzBox: { ...state.settings.fritzBox, ...body.fritzBox },
    zigbee2mqtt: { ...state.settings.zigbee2mqtt, ...body.zigbee2mqtt },
    weather: { ...state.settings.weather, ...body.weather },
    dashboardPrefs: {
      ...state.settings.dashboardPrefs,
      ...body.dashboardPrefs,
      activeProfileId:
        body.dashboardPrefs && 'activeProfileId' in body.dashboardPrefs
          ? body.dashboardPrefs.activeProfileId ?? ''
          : state.settings.dashboardPrefs.activeProfileId,
      profileOverviewLayouts: {
        ...(state.settings.dashboardPrefs.profileOverviewLayouts ?? {}),
        ...(body.dashboardPrefs?.profileOverviewLayouts ?? {}),
      },
      adminPasswordHash: state.settings.dashboardPrefs.adminPasswordHash,
      mediaAccounts: {
        ...state.settings.dashboardPrefs.mediaAccounts,
        ...body.dashboardPrefs?.mediaAccounts,
      },
    },
    spotify: { ...state.settings.spotify, ...body.spotify },
    youtube: { ...state.settings.youtube, ...body.youtube },
    bring: { ...state.settings.bring, ...body.bring },
    transitSocial: body.transitSocial
      ? {
          ...(state.settings.transitSocial ?? {
            enabled: true,
            channels: [],
            filter: { minRelevanceScore: 25, includeKeywords: [], excludeKeywords: [], maxAgeHours: 72 },
          }),
          ...body.transitSocial,
          filter: {
            ...(state.settings.transitSocial?.filter ?? {
              minRelevanceScore: 25,
              includeKeywords: [],
              excludeKeywords: [],
              maxAgeHours: 72,
            }),
            ...body.transitSocial.filter,
          },
          bvgApi: body.transitSocial.bvgApi
            ? {
                ...(state.settings.transitSocial?.bvgApi ?? {
                  enabled: true,
                  baseUrl: 'https://v6.bvg.transport.rest',
                  stops: [],
                  durationMinutes: 60,
                }),
                ...body.transitSocial.bvgApi,
              }
            : state.settings.transitSocial?.bvgApi,
        }
      : state.settings.transitSocial,
    cameras: body.cameras
      ? {
          ...(state.settings.cameras ?? { enabled: true, ffmpegPath: '', cameras: [] }),
          ...body.cameras,
          cameras: Array.isArray(body.cameras.cameras)
            ? body.cameras.cameras
            : state.settings.cameras?.cameras ?? [],
        }
      : state.settings.cameras,
    automations: body.automations ?? state.settings.automations,
    trustedMacs: body.trustedMacs ?? state.settings.trustedMacs,
    deviceOverrides: body.deviceOverrides ?? state.settings.deviceOverrides ?? {},
  };
  state.settings = await saveSettings(
    preserveExistingSecrets(state.settings, merged, clearSecrets)
  );
  // Immediately reflect enabled/disabled calendar & WebUntis sources in live snapshot
  const prevByCalId = new Map(state.snapshot.calendarSources.map((s) => [s.id, s]));
  const enabledCalIds = new Set(state.settings.calendars.filter((c) => c.enabled).map((c) => c.id));
  const nextCalSources = state.settings.calendars.map((c) => {
    const prev = prevByCalId.get(c.id);
    if (!c.enabled) return { ...c, eventCount: 0 };
    return prev ? { ...prev, ...c } : c;
  });
  const nextBase = {
    ...state.snapshot,
    calendarSources: nextCalSources,
    calendarEvents: state.snapshot.calendarEvents.filter((ev) => enabledCalIds.has(ev.sourceId)),
    webUntisData: (state.snapshot.webUntisData ?? []).filter((d) => enabledCalIds.has(d.sourceId)),
  };
  state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  rescheduleAutoScan();
  syncHueLiveMonitor();
  syncMotionDetectors(state.settings.cameras);
  void performFullRefresh(true);
  res.json({ ok: true, settings: sanitizeSettingsForClient(state.settings, true) });
});

// Public Transit routes mounted via server/routes/transitRouter.ts
app.use(createTransitRouter({ getSettings: () => state.settings }));

// ── Admin-Controlled RTSP Cameras (Live MJPEG, Snapshot & Lossless Recording) ─

app.get('/api/cameras', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin, {
    cameraSelected: hasSelectedCamera(state.settings.cameras, session.profile),
  });
  if (!eff.visible.cameras) {
    res.status(403).json({ ok: false, error: 'Forbidden: no camera access.' });
    return;
  }
  const camSettings = state.settings.cameras;
  const ffmpegBin = resolveFfmpegBinary(camSettings?.ffmpegPath);
  const allCams = camSettings?.cameras ?? [];
  const accessible = allCams.filter((c) => canAccessCamera(camSettings, c, ctx));

  const runtimeList = await Promise.all(
    accessible.map(async (c) => {
      const recState = getCameraRecordingState(c.id);
      const streamStats = getCameraStreamStats(c.id);
      const motionState = getCameraMotionState(c.id);
      const [recs, motionSnaps] = await Promise.all([
        listCameraRecordings(c.id),
        listMotionSnapshots(c.id),
      ]);
      return {
        config: ctx.isAdmin
          ? c
          : {
              ...c,
              // Hide raw unauthenticated RTSP URLs from non-admin clients
              mainStreamUrl: '',
              subStreamUrl: '',
            },
        recording: recState.recording,
        recordingStartedAt: recState.startedAt,
        recordingsCount: recs.length,
        sharedStreamActive: streamStats.sharedStreamActive,
        activeViewers: streamStats.activeViewers,
        activeQuality: streamStats.activeQuality,
        lastFrameAgeMs: streamStats.lastFrameAgeMs,
        hasAudio: streamStats.hasAudio,
        streamFormat: streamStats.streamFormat,
        motionActive: motionState.motionActive,
        motionCount: motionSnaps.length,
        lastMotionAt: motionState.lastMotionAt ?? motionSnaps[0]?.createdAt,
        lastMotionScorePct: motionState.lastMotionScorePct ?? motionSnaps[0]?.scorePct,
      };
    })
  );

  res.json({
    ok: true,
    enabled: Boolean(camSettings?.enabled),
    ffmpegAvailable: Boolean(ffmpegBin),
    ffmpegPath: ctx.isAdmin ? ffmpegBin ?? '' : '',
    cameras: runtimeList,
  });
});

app.get('/api/cameras/:id/live.mp4', (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
    return;
  }
  const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
  streamCameraFmp4(camera, quality, req, res, camSettings?.ffmpegPath);
});

app.get('/api/cameras/:id/stream', (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
    return;
  }
  const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
  streamCameraMjpeg(camera, quality, req, res, camSettings?.ffmpegPath);
});

app.get('/api/cameras/:id/snapshot', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff auf diese Kamera ist nicht freigegeben.' });
    return;
  }
  const quality = req.query.quality === 'main' ? 'main' : req.query.quality === 'sub' ? 'sub' : camera.defaultQuality;
  const result = await captureCameraSnapshot(camera, quality, camSettings?.ffmpegPath);
  if (!result.ok) {
    res.status(502).json({ ok: false, error: result.error });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'no-store');
  if (req.query.download === '1') {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    res.setHeader('Content-Disposition', `attachment; filename="${camera.id}-${stamp}.jpg"`);
  }
  res.send(result.jpeg);
});

app.post('/api/cameras/:id/recording/start', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !ctx.isAdmin || !camSettings?.enabled || !camera.enabled || !camera.allowRecording) {
    res.status(403).json({ ok: false, error: 'Aufnahme ist nur im Admin-Modus für freigegebene Kameras erlaubt.' });
    return;
  }
  const result = await startCameraRecording(camera, camSettings.ffmpegPath);
  if (!result.ok) {
    res.status(500).json(result);
    return;
  }
  logEvent('info', 'cameras', `Started lossless segment recording for "${camera.name}"`);
  res.json(result);
});

app.post('/api/cameras/:id/recording/stop', (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  if (!ctx.isAdmin) {
    res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
    return;
  }
  const result = stopCameraRecording(req.params.id);
  logEvent('info', 'cameras', `Stopped recording for camera ${req.params.id}`);
  res.json(result);
});

app.get('/api/cameras/:id/recordings', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
    return;
  }
  const recordings = await listCameraRecordings(camera.id);
  res.json({ ok: true, recordings });
});

app.get('/api/cameras/:id/recordings/:file', (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
    return;
  }
  const fullPath = resolveRecordingFilePath(camera.id, req.params.file);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Aufnahme nicht gefunden.' });
    return;
  }
  res.sendFile(fullPath);
});

app.delete('/api/cameras/:id/recordings/:file', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  if (!ctx.isAdmin) {
    res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
    return;
  }
  const fullPath = resolveRecordingFilePath(req.params.id, req.params.file);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Aufnahme nicht gefunden.' });
    return;
  }
  await fs.promises.unlink(fullPath);
  res.json({ ok: true });
});

app.post('/api/cameras/:id/motion/toggle', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  if (!ctx.isAdmin) {
    res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
    return;
  }
  const camSettings = state.settings.cameras;
  if (!camSettings) {
    res.status(404).json({ ok: false, error: 'Keine Kameras konfiguriert.' });
    return;
  }
  const camera = camSettings.cameras.find((c) => c.id === req.params.id);
  if (!camera) {
    res.status(404).json({ ok: false, error: 'Kamera nicht gefunden.' });
    return;
  }
  const nextEnabled =
    typeof (req.body as { enabled?: unknown })?.enabled === 'boolean'
      ? Boolean((req.body as { enabled?: boolean }).enabled)
      : !Boolean(camera.motionDetection?.enabled);

  const nextMotion = normalizeMotionConfig({
    ...camera.motionDetection,
    enabled: nextEnabled,
  });

  state.settings = await saveSettings({
    ...state.settings,
    cameras: {
      ...camSettings,
      cameras: camSettings.cameras.map((c) =>
        c.id === camera.id ? { ...c, motionDetection: nextMotion } : c
      ),
    },
  });

  syncMotionDetectors(state.settings.cameras);
  logEvent(
    'info',
    'cameras',
    `Motion detection ${nextEnabled ? 'enabled' : 'disabled'} for "${camera.name}"`
  );
  res.json({ ok: true, enabled: nextEnabled, motionDetection: nextMotion });
});

app.get('/api/cameras/:id/motion/snapshots', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
    return;
  }
  const snapshots = await listMotionSnapshots(camera.id);
  res.json({ ok: true, snapshots });
});

app.get('/api/cameras/:id/motion/snapshots/:file', (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = state.settings.cameras;
  const camera = (camSettings?.cameras ?? []).find((c) => c.id === req.params.id);
  if (!camera || !canAccessCamera(camSettings, camera, ctx)) {
    res.status(403).json({ ok: false, error: 'Zugriff verweigert.' });
    return;
  }
  const fullPath = resolveMotionSnapshotFilePath(camera.id, req.params.file);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Screenshot nicht gefunden.' });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(fullPath)}"`);
  }
  res.sendFile(fullPath);
});

app.delete('/api/cameras/:id/motion/snapshots/:file', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  if (!ctx.isAdmin) {
    res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
    return;
  }
  const fullPath = resolveMotionSnapshotFilePath(req.params.id, req.params.file);
  if (!fullPath || !fs.existsSync(fullPath)) {
    res.status(404).json({ ok: false, error: 'Screenshot nicht gefunden.' });
    return;
  }
  await fs.promises.unlink(fullPath);
  res.json({ ok: true });
});

app.delete('/api/cameras/:id/motion/snapshots', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  if (!ctx.isAdmin) {
    res.status(403).json({ ok: false, error: 'Nur im Admin-Modus erlaubt.' });
    return;
  }
  const deleted = await clearMotionSnapshots(req.params.id);
  res.json({ ok: true, deleted });
});

app.post('/api/cameras/test', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const { url, ffmpegPath } = (req.body ?? {}) as { url?: string; ffmpegPath?: string };
  if (typeof ffmpegPath === 'string' && ffmpegPath.trim() && !isAllowedFfmpegPath(ffmpegPath)) {
    res.status(400).json({ ok: false, error: 'Invalid ffmpegPath: only ffmpeg binaries are permitted.' });
    return;
  }
  const result = await testCameraConnection(
    String(url ?? ''),
    ffmpegPath ?? state.settings.cameras?.ffmpegPath
  );
  res.json(result);
});

function getAllowedProxyOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawUrls: string[] = [
    ...state.snapshot.services.map((s) => s.url),
    ...state.settings.customServices.map((s) => s.url),
  ];
  if (isHomeAssistantConfigured(state.settings)) {
    rawUrls.push(state.settings.homeAssistant.url.trim());
  }
  if (state.settings.fritzBox?.url) rawUrls.push(state.settings.fritzBox.url);
  for (const raw of rawUrls) {
    try {
      allowed.add(new URL(raw).origin);
    } catch {
      // ignore invalid url
    }
  }
  return allowed;
}

// ── Safe Same-Window LAN Reverse Proxy (bypasses X-Frame-Options, gzip, WS & LAN self-signed certs) ─

app.use('/api/lan-proxy/:encodedOrigin', (req, res) => {
  if (!canUseLanProxy(req)) {
    res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
    return;
  }
  void handleLanProxyRequest(req, res, getAllowedProxyOrigins(), state.snapshot.devices);
});

const distDir = path.resolve(process.cwd(), 'dist');

app.post('/api/devices/manual', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = (req.body ?? {}) as {
    name?: string;
    ip?: string;
    mac?: string;
    category?: NetworkDevice['category'];
  };
  const name = body.name?.trim();
  const ip = body.ip?.trim();
  if (!name || !ip || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) {
    res.status(400).json({ ok: false, error: 'Name und gültige IPv4-Adresse erforderlich.' });
    return;
  }
  // Devices outside the scanned subnet are filtered out of the list, so they are refused up front
  const subnet = parseCidr(state.snapshot.scan.subnet) ?? parseCidr(state.settings.customSubnet);
  if (subnet && !isIpInCidr(ip, subnet)) {
    res.status(400).json({
      ok: false,
      error: `Die IP ${ip} liegt außerhalb des gescannten Subnetzes ${subnet.cidr}.`,
    });
    return;
  }
  const id = `manual-${ip}`;
  const mac = body.mac?.trim() ? body.mac.trim().toUpperCase() : undefined;
  const category = body.category || 'unknown';
  const entry = { id, name, ip, mac, category, addedAt: new Date().toISOString() };

  const nextManual = [
    ...(state.hub.manualDevices ?? []).filter((d) => d.ip !== ip && d.id !== id),
    entry,
  ];
  const nextIgnored = (state.hub.ignoredDeviceIds ?? []).filter(
    (x) => x !== id && x !== ip && x !== `dev-${ip}` && (!mac || x !== mac)
  );
  state.hub = await saveHubData({
    ...state.hub,
    manualDevices: nextManual,
    deletedDeviceIds: [],
    ignoredDeviceIds: nextIgnored,
  });

  const merged = await mergeAndTrackDevices(
    state.snapshot.devices.filter((d) => d.status === 'online'),
    state.snapshot.scan.subnet
  );
  state.snapshot = { ...state.snapshot, devices: merged, stats: computeStats({ ...state.snapshot, devices: merged }) };
  broadcastSnapshot();
  res.json({ ok: true, device: entry, devices: merged });
});

app.delete('/api/devices/:id', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const targetId = decodeURIComponent(req.params.id);
  const existing = state.snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
  const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
  const macKey = existing?.mac?.toUpperCase();

  // Normal delete removes the device completely (and clears any stale delete/ignore entry)
  // so the next LAN scan will re-discover it cleanly if it is still active on the network.
  const nextManual = (state.hub.manualDevices ?? []).filter(
    (d) => d.id !== targetId && d.ip !== ipKey
  );
  const nextKnown = { ...(state.hub.knownDevices ?? {}) };
  delete nextKnown[ipKey];
  const stripKeys = new Set([targetId, ipKey, `dev-${ipKey}`, `manual-${ipKey}`, ...(macKey ? [macKey] : [])]);
  const nextDeleted = (state.hub.deletedDeviceIds ?? []).filter((x) => !stripKeys.has(x));
  const nextIgnored = (state.hub.ignoredDeviceIds ?? []).filter((x) => !stripKeys.has(x));

  state.hub = await saveHubData({
    ...state.hub,
    manualDevices: nextManual,
    knownDevices: nextKnown,
    deletedDeviceIds: nextDeleted,
    ignoredDeviceIds: nextIgnored,
  });

  const nextDevices = state.snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
  state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, devices: nextDevices });
});

app.get('/api/devices/ignored', (_req, res) => {
  res.json({ ok: true, ignored: state.hub.ignoredDeviceIds ?? [] });
});

app.post('/api/devices/:id/ignore', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const targetId = decodeURIComponent(req.params.id);
  const existing = state.snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
  const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
  const nextIgnored = Array.from(new Set([...(state.hub.ignoredDeviceIds ?? []), ipKey]));
  const nextKnown = { ...(state.hub.knownDevices ?? {}) };
  delete nextKnown[ipKey];

  state.hub = await saveHubData({
    ...state.hub,
    knownDevices: nextKnown,
    ignoredDeviceIds: nextIgnored,
  });

  const nextDevices = state.snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
  state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, ignored: nextIgnored, devices: nextDevices });
});

app.post('/api/devices/unignore', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = (req.body ?? {}) as { id?: string };
  const nextIgnored = body.id
    ? (state.hub.ignoredDeviceIds ?? []).filter((x) => x !== body.id)
    : [];
  state.hub = await saveHubData({
    ...state.hub,
    ignoredDeviceIds: nextIgnored,
  });
  res.json({ ok: true, ignored: nextIgnored });
});

app.post('/api/devices/cleanup', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const offlineDevices = state.snapshot.devices.filter((d) => d.status === 'offline');
  const offlineIds = new Set(offlineDevices.map((d) => d.id));
  const offlineIps = new Set(offlineDevices.map((d) => d.ip));

  const nextKnown = { ...(state.hub.knownDevices ?? {}) };
  for (const ip of offlineIps) delete nextKnown[ip];
  const nextManual = (state.hub.manualDevices ?? []).filter((d) => !offlineIps.has(d.ip));

  state.hub = await saveHubData({
    ...state.hub,
    manualDevices: nextManual,
    knownDevices: nextKnown,
  });

  const nextDevices = state.snapshot.devices.filter((d) => !offlineIds.has(d.id));
  state.snapshot = { ...state.snapshot, devices: nextDevices, stats: computeStats({ ...state.snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, removedCount: offlineDevices.length, devices: nextDevices });
});

app.get('/api/cleanup/audit', (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildCleanupAudit(state.settings, state.hub, state.snapshot));
});

app.post('/api/cleanup/purge', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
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

if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
}

// Referer-based fallback (mounted AFTER all /api/* routes so it never intercepts OneHome APIs)
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const refOrigin = extractProxyOriginFromReferer(req.headers.referer);
  if (!refOrigin) return next();
  if (!canUseLanProxy(req)) {
    res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
    return;
  }
  if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
    res.redirect(307, `/api/lan-proxy/${refOrigin}${req.originalUrl}`);
    return;
  }
  void handleLanProxyRequest(
    req,
    res,
    getAllowedProxyOrigins(),
    state.snapshot.devices,
    refOrigin,
    req.originalUrl
  );
});

// Cookie-based fallback for chained ES module / XHR / iframe requests that miss OneHome's own dist/ files
app.use((req, res, next) => {
  if (req.path === '/' || req.path.startsWith('/api/')) return next();
  if (req.headers['sec-fetch-dest'] === 'document') return next();
  const cookieOrigin = extractProxyOriginFromCookie(req.headers.cookie);
  if (!cookieOrigin) return next();
  if (!canUseLanProxy(req)) {
    res.status(403).json({ ok: false, error: 'Forbidden: authentication required for LAN proxy.' });
    return;
  }
  if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
    res.redirect(307, `/api/lan-proxy/${cookieOrigin}${req.originalUrl}`);
    return;
  }
  void handleLanProxyRequest(
    req,
    res,
    getAllowedProxyOrigins(),
    state.snapshot.devices,
    cookieOrigin,
    req.originalUrl
  );
});

if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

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
  // Periodic flag-based Bring! shopping list sync (every 60 seconds) — removes completed items & books into inventory
  startBringAutoSyncTimers();
});

httpServer.on('upgrade', (req, socket, head) => {
  const urlStr = req.url ?? '';
  if (
    (urlStr.startsWith('/api/lan-proxy/') ||
      extractProxyOriginFromReferer(req.headers.referer) ||
      extractProxyOriginFromCookie(req.headers.cookie)) &&
    canUseLanProxy(req)
  ) {
    void handleLanProxyUpgrade(req, socket, head, getAllowedProxyOrigins(), state.snapshot.devices);
    return;
  }
  socket.destroy();
});

const handleServerShutdown = () => {
  stopHueLiveMonitor();
  shutdownAllCameraStreams();
  process.exit(0);
};
process.once('SIGINT', handleServerShutdown);
process.once('SIGTERM', handleServerShutdown);
