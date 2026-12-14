import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express from 'express';
import type {
  DeviceCategory,
  FamilyProfile,
  FamilyProfilePayload,
  HubData,
  IntegrationSettings,
  NetworkDevice,
  SpotifySettings,
} from '../shared/types.js';
import {
  DEFAULT_FAMILY_TASK_TEMPLATES,
  appendLedger,
  drawRewardFromChest,
  getOrCreateAccount,
  getTaskAssignedUserIds,
  isIndividualMultiTask,
  resetRecurringTasksForToday,
  saveRewardsStore,
  todayDateIso,
} from './rewardsStore.js';
import { isBringConnected, preserveExistingSecrets, saveSettings } from './configStore.js';
import { getDataDir } from './dataDir.js';
import {
  SERVER_STARTED_AT,
  getRunningCommit,
  readHostWatcherStatus,
  runGitCmd,
  toShortCommit,
} from './systemUpdate.js';
import {
  deriveInitials,
  hashProfilePin,
  normalizeProfile,
  sanitizeHubForClient,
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
  importChefkochRecipe,
  listBringLists,
  fetchBringListItems,
  removeItemsFromBring,
  searchChefkochRecipes,
  sendItemsToBring,
} from './recipesBring.js';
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
import {
  canEditDomain,
  canManageTargetProfile,
  clampUserPreferences,
  needsPinForElevatedRights,
  resolveEffectiveProfileModules,
  hasSelectedCamera,
  type EditDomain,
} from '../shared/profilePermissions.js';
import { mergeDuplicateIngredients } from '../shared/ingredientMatching.js';
import { cleanRecipeRecord, saveRecipesStore } from './recipesStore.js';
import {
  KITCHEN_BASICS_PRESET,
  bookPurchasesIntoPantry,
  cleanCatalogEntry,
  cleanPantryItem,
  deductRecipeIngredientsFromPantry,
  evaluateRecipeAgainstPantry,
  importKitchenBasicsIntoPantry,
  learnProductsIntoCatalog,
  saveInventoryStore,
  saveProductCatalogStore,
} from './inventoryStore.js';
import {
  extractRequestSession,
  filterHubForProfile,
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
import {
  MAX_PROFILE_BG_BYTES,
  PROFILE_AVATAR_DIR,
  PROFILE_BG_DIR,
  detectImageExtension,
  removeProfileAvatarFiles,
  removeProfileBackgroundFiles,
  safeProfileAvatarKey,
  safeProfileBgKey,
} from './lib/profileMedia.js';
import { createRewardsAward } from './lib/rewardsAward.js';
import { sanitizeSettingsForClient } from './lib/settingsSanitize.js';
import { applyTrustedFlags, computeStats, getDeviceOverrideKey } from './lib/snapshotStats.js';
import { createSseHub, type SseClientEntry } from './lib/sse.js';
import {
  applyProfileTaskAssignments,
  reviewerName,
  sameStringList,
  setTaskReview,
  syncAggregateIndividualStatus,
  validateTodoListsWrite,
} from './lib/todoRules.js';
import { createProfileSessionRenewal } from './middleware/profileSessionRenewal.js';
import { createSessionGuards, isRewardsManager, isStrictAdminSession } from './middleware/sessionGuards.js';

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

app.get('/api/hub', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  const reset = resetRecurringTasksForToday(state.hub.todoLists);
  if (reset.changed) {
    state.hub = await saveHubData({ ...state.hub, todoLists: reset.lists });
  }
  res.json(sanitizeHubForClient(filterHubForProfile(state.hub, session.profile, session.isAdmin)));
});

app.put('/api/hub', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  if (!session.isAdmin && !session.profile) {
    res.status(403).json({ ok: false, error: 'Forbidden: guest mode is read-only.' });
    return;
  }
  const body = req.body as Partial<HubData>;

  // Field-level write guard BEFORE any write (incl. catalog learning). A field only counts as a
  // change when it is sent AND differs from the stored value, so unchanged partial payloads pass.
  const HUB_FIELD_RULES: Array<[keyof HubData, EditDomain | 'admin']> = [
    ['shoppingList', 'shopping'],
    ['inventory', 'shopping'],
    ['mealPlan', 'meals'],
    ['mealCalendar', 'meals'],
    ['savedRecipes', 'meals'],
    ['knownDevices', 'admin'],
    ['manualDevices', 'admin'],
    ['deletedDeviceIds', 'admin'],
    ['ignoredDeviceIds', 'admin'],
  ];
  for (const [field, rule] of HUB_FIELD_RULES) {
    if (body[field] === undefined) continue;
    if (JSON.stringify(body[field]) === JSON.stringify(state.hub[field])) continue;
    const allowed = rule === 'admin' ? session.isAdmin : canEditDomain(session.profile, session.isAdmin, rule);
    if (!allowed) {
      res.status(403).json({
        ok: false,
        ...(rule === 'admin' ? { code: 'admin_required' } : {}),
        error: `Forbidden: no permission to modify "${field}".`,
      });
      return;
    }
  }

  // Auto-learn any new products added to OneHome's shoppingList into `data/productCatalog.json`
  if (Array.isArray(body.shoppingList) && body.shoppingList.length > 0) {
    const learned = learnProductsIntoCatalog(
      state.productCatalog,
      body.shoppingList.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        category: item.category,
        createdByProfileId: item.createdByProfileId,
        createdByName: item.createdByName,
      }))
    );
    if (learned.addedCount > 0) {
      state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
  }
  let nextProfiles = state.hub.familyProfiles ?? [];
  if (Array.isArray(body.familyProfiles) && session.isAdmin) {
    const existingById = new Map((state.hub.familyProfiles ?? []).map((p) => [p.id, p]));
    const candidate = body.familyProfiles.map((p) => {
      const prev = existingById.get(p.id);
      return normalizeProfile({
        ...p,
        pinHash: prev?.pinHash,
        createdAt: prev?.createdAt ?? p.createdAt,
        updatedAt: new Date().toISOString(),
      });
    });
    if (!candidate.some((p) => p.role === 'admin')) {
      res.status(400).json({ ok: false, error: 'At least one Admin/Parent profile must remain.' });
      return;
    }
    nextProfiles = await saveProfilesStore(candidate);
  }

  let nextTodoLists = state.hub.todoLists;
  const storedTodos = JSON.stringify(state.hub.todoLists);
  if (Array.isArray(body.todoLists)) {
    const validated = validateTodoListsWrite(state.hub.todoLists, body.todoLists, session);
    if (!validated.ok) {
      res.status(403).json({ ok: false, error: validated.error });
      return;
    }
    nextTodoLists = validated.todoLists;
  }

  let nextMediaPresets = state.hub.mediaPresets;
  if (Array.isArray(body.mediaPresets)) {
    const activeProfileId = session.profile?.id;
    // Preserve all presets owned by OTHER profiles (and any Spotify presets not belonging to active profile)
    const untouchedOtherPresets = state.hub.mediaPresets.filter((p) => {
      if (p.kind === 'spotify') {
        return !activeProfileId || p.profileId !== activeProfileId;
      }
      return Boolean(p.profileId && p.profileId !== activeProfileId);
    });
    // Strictly tag all incoming Spotify presets with the active profileId (never allow shared/untagged Spotify presets!)
    const sanitizedIncoming: HubData['mediaPresets'] = [];
    for (const raw of body.mediaPresets) {
      if (!raw || !raw.url) continue;
      if (raw.kind === 'spotify') {
        if (!activeProfileId) continue;
        // Ignore any Spotify preset belonging to a different profile
        if (raw.profileId && raw.profileId !== activeProfileId) continue;
        sanitizedIncoming.push({
          ...raw,
          profileId: activeProfileId,
        });
      } else {
        if (raw.profileId && raw.profileId !== activeProfileId) continue;
        sanitizedIncoming.push(raw);
      }
    }
    const seenIds = new Set<string>();
    nextMediaPresets = [...untouchedOtherPresets, ...sanitizedIncoming].filter((p) => {
      if (seenIds.has(p.id)) return false;
      seenIds.add(p.id);
      return true;
    });
  }

  const incomingKnownDevices =
    body.knownDevices && typeof body.knownDevices === 'object' && !Array.isArray(body.knownDevices)
      ? body.knownDevices
      : state.hub.knownDevices;
  const incomingManualDevices = Array.isArray(body.manualDevices)
    ? body.manualDevices
    : state.hub.manualDevices;
  const incomingDeletedDeviceIds = Array.isArray(body.deletedDeviceIds)
    ? body.deletedDeviceIds
    : state.hub.deletedDeviceIds;
  const incomingIgnoredDeviceIds = Array.isArray(body.ignoredDeviceIds)
    ? body.ignoredDeviceIds
    : state.hub.ignoredDeviceIds;
  const incomingInventory = Array.isArray(body.inventory)
    ? body.inventory
    : state.hub.inventory;

  state.hub = await saveHubData({
    mealPlan: Array.isArray(body.mealPlan) ? body.mealPlan : state.hub.mealPlan,
    mealCalendar:
      body.mealCalendar && typeof body.mealCalendar === 'object'
        ? body.mealCalendar
        : state.hub.mealCalendar ?? {},
    savedRecipes: Array.isArray(body.savedRecipes) ? body.savedRecipes : state.hub.savedRecipes ?? [],
    shoppingList: Array.isArray(body.shoppingList) ? body.shoppingList : state.hub.shoppingList,
    mediaPresets: nextMediaPresets,
    todoLists: nextTodoLists,
    familyProfiles: nextProfiles,
    ...(incomingKnownDevices ? { knownDevices: incomingKnownDevices } : {}),
    ...(incomingManualDevices ? { manualDevices: incomingManualDevices } : {}),
    ...(incomingDeletedDeviceIds ? { deletedDeviceIds: incomingDeletedDeviceIds } : {}),
    ...(incomingIgnoredDeviceIds ? { ignoredDeviceIds: incomingIgnoredDeviceIds } : {}),
    ...(incomingInventory ? { inventory: incomingInventory } : {}),
  });
  if (JSON.stringify(state.hub.todoLists) !== storedTodos) broadcastHubChanged();
  res.json({
    ok: true,
    hub: sanitizeHubForClient(filterHubForProfile(state.hub, session.profile, session.isAdmin)),
  });
});

// ── To-Do Workflow, Four-Eyes Approval, Points, 5-Day Streaks & Treasure Chests ──

app.get('/api/rewards', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!session.isAdmin && !session.profile) {
    res.status(403).json({ ok: false, error: 'Forbidden: guest mode cannot access rewards.' });
    return;
  }
  res.json({
    ok: true,
    rewards: state.rewards,
    templates: DEFAULT_FAMILY_TASK_TEMPLATES,
  });
});

app.put('/api/rewards/config', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Belohnungen & Schatztruhen konfigurieren.' });
    return;
  }
  const body = (req.body ?? {}) as {
    chests?: typeof state.rewards.chests;
    rewards?: typeof state.rewards.rewards;
    streakRule?: typeof state.rewards.streakRule;
  };
  state.rewards = await saveRewardsStore({
    ...state.rewards,
    ...(Array.isArray(body.chests) ? { chests: body.chests } : {}),
    ...(Array.isArray(body.rewards) ? { rewards: body.rewards } : {}),
    ...(body.streakRule
      ? {
          streakRule: {
            enabled: Boolean(body.streakRule.enabled),
            requiredDays: Math.max(1, Math.min(30, Number(body.streakRule.requiredDays) || 5)),
            bonusChestId: String(body.streakRule.bonusChestId || 'chest-streak'),
            onlyDailyTasks: body.streakRule.onlyDailyTasks !== false,
          },
        }
      : {}),
  });
  logEvent('info', 'rewards', 'Updated chests, reward pool, and streak configuration');
  res.json({ ok: true, rewards: state.rewards });
});

app.post('/api/rewards/points/adjust', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Punkte manuell anpassen.' });
    return;
  }
  const body = (req.body ?? {}) as { profileId?: string; delta?: number; reason?: string };
  const profileId = String(body.profileId || '').trim();
  const delta = Math.round(Number(body.delta ?? 0));
  if (!profileId || !Number.isFinite(delta) || delta === 0) {
    res.status(400).json({ ok: false, error: 'Ungültige Profil-ID oder Punkte-Differenz.' });
    return;
  }
  const account = getOrCreateAccount(state.rewards, profileId);
  account.points = Math.max(0, account.points + delta);
  appendLedger(
    state.rewards,
    {
      profileId,
      delta,
      reason: String(body.reason || '').trim() || (delta > 0 ? 'Manuelle Gutschrift' : 'Manuelle Korrektur'),
      source: 'manual_adjustment',
      actorProfileId: session.profile?.id,
      actorName: session.profile?.displayName || session.profile?.name || 'Admin',
    },
    account.points
  );
  state.rewards = await saveRewardsStore(state.rewards);
  res.json({ ok: true, rewards: state.rewards, account });
});

app.post('/api/rewards/streak/adjust', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen den Streak korrigieren.' });
    return;
  }
  const body = (req.body ?? {}) as { profileId?: string; currentStreak?: number; reset?: boolean };
  const profileId = String(body.profileId || '').trim();
  if (!profileId) {
    res.status(400).json({ ok: false, error: 'Fehlende Profil-ID.' });
    return;
  }
  const account = getOrCreateAccount(state.rewards, profileId);
  if (body.reset) {
    account.currentStreak = 0;
    account.lastCompletedDate = undefined;
    account.lastStreakBonusCycleKey = undefined;
  } else if (typeof body.currentStreak === 'number' && Number.isFinite(body.currentStreak)) {
    account.currentStreak = Math.max(0, Math.round(body.currentStreak));
    account.longestStreak = Math.max(account.longestStreak, account.currentStreak);
  }
  state.rewards = await saveRewardsStore(state.rewards);
  res.json({ ok: true, rewards: state.rewards, account });
});

app.post('/api/rewards/chests/open', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Bitte wähle zuerst ein Profil aus.' });
    return;
  }
  const body = (req.body ?? {}) as { chestId?: string; bonusChestId?: string; profileId?: string };
  const targetProfileId =
    (isRewardsManager(session) && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
  if (!targetProfileId) {
    res.status(400).json({ ok: false, error: 'Kein aktives Mitgliedsprofil gewählt.' });
    return;
  }

  const account = getOrCreateAccount(state.rewards, targetProfileId);
  let chestId = String(body.chestId || '').trim();
  const bonusChest = body.bonusChestId
    ? state.rewards.bonusChests.find(
        (b) => b.id === body.bonusChestId && b.profileId === targetProfileId && !b.opened
      )
    : undefined;

  if (body.bonusChestId && !bonusChest) {
    res.status(404).json({ ok: false, error: 'Bonus-Truhe nicht gefunden oder bereits geöffnet.' });
    return;
  }
  if (bonusChest) {
    chestId = bonusChest.chestId;
  }

  const chest = state.rewards.chests.find((c) => c.id === chestId && c.active);
  if (!chest) {
    res.status(404).json({ ok: false, error: 'Schatztruhe nicht gefunden oder deaktiviert.' });
    return;
  }

  if (!bonusChest) {
    if (chest.tier === 'streak' && chest.cost <= 0) {
      res.status(400).json({ ok: false, error: 'Die Streak-Bonus-Truhe wird automatisch nach dem Wochen-Streak freigeschaltet.' });
      return;
    }
    if (account.points < chest.cost) {
      res.status(400).json({
        ok: false,
        error: `Nicht genug Punkte (${account.points}/${chest.cost} Pkt.).`,
      });
      return;
    }
  }

  const drawn = drawRewardFromChest({ store: state.rewards, profileId: targetProfileId, chestId: chest.id });
  if (!drawn.ok || !drawn.reward) {
    res.status(400).json({ ok: false, error: drawn.error || 'Keine Belohnung im Truhen-Pool.' });
    return;
  }

  const reward = drawn.reward;
  if (!bonusChest && chest.cost > 0) {
    account.points -= chest.cost;
    appendLedger(
      state.rewards,
      {
        profileId: targetProfileId,
        delta: -chest.cost,
        reason: `Truhe geöffnet: ${chest.name} → ${reward.title}`,
        source: 'chest',
        chestId: chest.id,
        rewardId: reward.id,
      },
      account.points
    );
  } else {
    appendLedger(
      state.rewards,
      {
        profileId: targetProfileId,
        delta: 0,
        reason: `Bonus-Truhe geöffnet: ${chest.name} → ${reward.title}`,
        source: 'streak_bonus',
        chestId: chest.id,
        rewardId: reward.id,
      },
      account.points
    );
  }

  if (typeof reward.stock === 'number' && reward.stock > 0) {
    reward.stock -= 1;
  }

  const voucher = {
    id: `vch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    profileId: targetProfileId,
    rewardId: reward.id,
    title: reward.title,
    description: reward.description,
    icon: reward.icon,
    rarity: reward.rarity,
    source: bonusChest ? ('streak_chest' as const) : ('chest' as const),
    chestName: chest.name,
    wonAt: new Date().toISOString(),
    redeemed: false,
  };
  state.rewards.vouchers = [voucher, ...(state.rewards.vouchers ?? [])];

  if (bonusChest) {
    bonusChest.opened = true;
    bonusChest.openedAt = new Date().toISOString();
    bonusChest.wonVoucherId = voucher.id;
  }

  state.rewards = await saveRewardsStore(state.rewards);
  logEvent('info', 'rewards', `Opened ${chest.name} for ${targetProfileId} -> ${reward.title}`);
  res.json({ ok: true, voucher, reward, chest, rewards: state.rewards });
});

app.post('/api/rewards/direct/redeem', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Bitte wähle zuerst ein Profil aus.' });
    return;
  }
  const body = (req.body ?? {}) as { rewardId?: string; profileId?: string };
  const targetProfileId =
    (isRewardsManager(session) && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
  const reward = state.rewards.rewards.find(
    (r) => r.id === body.rewardId && r.active && r.directRedeemEnabled
  );
  if (!targetProfileId || !reward) {
    res.status(404).json({ ok: false, error: 'Direkt-Belohnung nicht verfügbar.' });
    return;
  }
  const cost = Math.max(1, Math.round(Number(reward.directCost ?? 0)));
  if (typeof reward.stock === 'number' && reward.stock <= 0) {
    res.status(400).json({ ok: false, error: 'Diese Belohnung ist aktuell vergriffen.' });
    return;
  }
  const account = getOrCreateAccount(state.rewards, targetProfileId);
  if (account.points < cost) {
    res.status(400).json({ ok: false, error: `Nicht genug Punkte (${account.points}/${cost} Pkt.).` });
    return;
  }

  account.points -= cost;
  if (typeof reward.stock === 'number' && reward.stock > 0) {
    reward.stock -= 1;
  }
  const voucher = {
    id: `vch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    profileId: targetProfileId,
    rewardId: reward.id,
    title: reward.title,
    description: reward.description,
    icon: reward.icon,
    rarity: reward.rarity,
    source: 'direct' as const,
    wonAt: new Date().toISOString(),
    redeemed: false,
  };
  state.rewards.vouchers = [voucher, ...(state.rewards.vouchers ?? [])];
  appendLedger(
    state.rewards,
    {
      profileId: targetProfileId,
      delta: -cost,
      reason: `Direkt eingelöst: ${reward.title}`,
      source: 'direct_reward',
      rewardId: reward.id,
    },
    account.points
  );
  state.rewards = await saveRewardsStore(state.rewards);
  res.json({ ok: true, voucher, rewards: state.rewards });
});

app.post('/api/rewards/vouchers/:id/fulfill', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Gutscheine abhaken.' });
    return;
  }
  const voucher = state.rewards.vouchers.find((v) => v.id === req.params.id);
  if (!voucher) {
    res.status(404).json({ ok: false, error: 'Gutschein nicht gefunden.' });
    return;
  }
  voucher.redeemed = true;
  voucher.redeemedAt = new Date().toISOString();
  voucher.redeemedByProfileId = session.profile?.id;
  voucher.redeemedByName = session.profile?.displayName || session.profile?.name || 'Admin';
  state.rewards = await saveRewardsStore(state.rewards);
  res.json({ ok: true, voucher, rewards: state.rewards });
});

app.post('/api/todos/:listId/items/:itemId/complete', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = state.hub.todoLists.find((l) => l.id === listId);
  const item = list?.items.find((it) => it.id === itemId);
  if (!list || !item) {
    res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
    return;
  }

  const manager = isRewardsManager(session);
  const assignedIds = getTaskAssignedUserIds(item);
  const completerId =
    (manager && body.profileId ? String(body.profileId).trim() : session.profile?.id) ||
    assignedIds[0] ||
    '';

  if (assignedIds.length > 0 && completerId && !assignedIds.includes(completerId) && !manager) {
    res.status(403).json({ ok: false, error: 'Diese Aufgabe ist anderen Familienmitgliedern zugewiesen.' });
    return;
  }

  const completerProfile = (state.hub.familyProfiles ?? []).find((p) => p.id === completerId);
  const completerName = completerProfile?.displayName || completerProfile?.name || 'Familie';
  const nowIso = new Date().toISOString();
  const today = todayDateIso();

  // Multi-assignee 'individual' mode: per-member completion & approval state
  if (isIndividualMultiTask(item)) {
    const targetId =
      completerId && assignedIds.includes(completerId)
        ? completerId
        : assignedIds.find((uid) => item.completionsByUser?.[uid]?.status !== 'done') || assignedIds[0];
    const targetProfile = (state.hub.familyProfiles ?? []).find((p) => p.id === targetId);
    const targetName = targetProfile?.displayName || targetProfile?.name || completerName;

    const prevEntry = item.completionsByUser?.[targetId];
    if (prevEntry?.status === 'done') {
      res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, pointsAwarded: 0 });
      return;
    }

    item.completionsByUser = { ...(item.completionsByUser ?? {}) };

    if (item.requiresApproval && !manager) {
      item.completionsByUser[targetId] = {
        status: 'pending_approval',
        completedAt: nowIso,
        completedByName: targetName,
      };
      setTaskReview(item, targetId, { status: 'submitted', at: nowIso, byName: targetName });
      syncAggregateIndividualStatus(item);
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();
      res.json({
        ok: true,
        pendingApproval: true,
        todoLists: state.hub.todoLists,
        rewards: state.rewards,
        pointsAwarded: 0,
      });
      return;
    }

    item.completionsByUser[targetId] = {
      status: 'done',
      completedAt: nowIso,
      completedByName: targetName,
      ...(manager ? { approvedByProfileId: session.profile?.id, approvedAt: nowIso } : {}),
    };
    item.lastResetDate = today;
    setTaskReview(
      item,
      targetId,
      item.requiresApproval ? { status: 'approved', at: nowIso, byName: reviewerName(session.profile) } : null
    );
    syncAggregateIndividualStatus(item);
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();

    const award = targetId
      ? await awardCompletedTask({ item, memberProfileId: targetId, actorProfile: session.profile })
      : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

    res.json({
      ok: true,
      pendingApproval: false,
      todoLists: state.hub.todoLists,
      rewards: state.rewards,
      ...award,
    });
    return;
  }

  // Standard single-assignee OR 'first_wins' mode: first completion finishes for all
  if (item.done || item.status === 'done') {
    res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, pointsAwarded: 0 });
    return;
  }

  // Four-eyes approval: if active and completed by a non-manager (`member`), hold for parent/admin confirmation
  if (item.requiresApproval && !manager) {
    item.done = false;
    item.status = 'pending_approval';
    item.completedByProfileId = completerId || undefined;
    item.completedByName = completerName;
    item.completedAt = nowIso;
    setTaskReview(item, completerId, { status: 'submitted', at: nowIso, byName: completerName });
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({
      ok: true,
      pendingApproval: true,
      todoLists: state.hub.todoLists,
      rewards: state.rewards,
      pointsAwarded: 0,
    });
    return;
  }

  item.done = true;
  item.status = 'done';
  item.completedByProfileId = completerId || undefined;
  item.completedByName = completerName;
  item.completedAt = nowIso;
  item.lastResetDate = today;
  if (manager) {
    item.approvedByProfileId = session.profile?.id;
    item.approvedAt = nowIso;
  }
  setTaskReview(
    item,
    completerId,
    item.requiresApproval ? { status: 'approved', at: nowIso, byName: reviewerName(session.profile) } : null
  );
  state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
  broadcastHubChanged();

  const award = completerId
    ? await awardCompletedTask({ item, memberProfileId: completerId, actorProfile: session.profile })
    : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

  res.json({
    ok: true,
    pendingApproval: false,
    todoLists: state.hub.todoLists,
    rewards: state.rewards,
    ...award,
  });
});

app.post('/api/todos/:listId/items/:itemId/approve', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Aufgaben freigeben.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = state.hub.todoLists.find((l) => l.id === listId);
  const item = list?.items.find((it) => it.id === itemId);
  if (!list || !item) {
    res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
    return;
  }
  const nowIso = new Date().toISOString();

  if (isIndividualMultiTask(item)) {
    const assignedIds = getTaskAssignedUserIds(item);
    const targetId =
      (body.profileId ? String(body.profileId).trim() : '') ||
      assignedIds.find((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval') ||
      '';
    if (!targetId) {
      res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, pointsAwarded: 0 });
      return;
    }
    const prev = item.completionsByUser?.[targetId];
    if (prev?.status === 'done') {
      res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, pointsAwarded: 0 });
      return;
    }
    const memberProfile = (state.hub.familyProfiles ?? []).find((p) => p.id === targetId);
    item.completionsByUser = { ...(item.completionsByUser ?? {}) };
    item.completionsByUser[targetId] = {
      status: 'done',
      completedAt: prev?.completedAt || nowIso,
      completedByName: prev?.completedByName || memberProfile?.displayName || memberProfile?.name,
      approvedByProfileId: session.profile?.id,
      approvedAt: nowIso,
    };
    item.lastResetDate = todayDateIso();
    setTaskReview(item, targetId, { status: 'approved', at: nowIso, byName: reviewerName(session.profile) });
    syncAggregateIndividualStatus(item);
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();

    const award = await awardCompletedTask({ item, memberProfileId: targetId, actorProfile: session.profile });
    res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, ...award });
    return;
  }

  if (item.done && item.status === 'done') {
    res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards, pointsAwarded: 0 });
    return;
  }
  const memberId = item.completedByProfileId || getTaskAssignedUserIds(item)[0] || '';
  item.done = true;
  item.status = 'done';
  item.approvedByProfileId = session.profile?.id;
  item.approvedAt = nowIso;
  item.lastResetDate = todayDateIso();
  setTaskReview(item, memberId, { status: 'approved', at: nowIso, byName: reviewerName(session.profile) });
  state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
  broadcastHubChanged();

  const award = memberId
    ? await awardCompletedTask({ item, memberProfileId: memberId, actorProfile: session.profile })
    : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

  res.json({
    ok: true,
    todoLists: state.hub.todoLists,
    rewards: state.rewards,
    ...award,
  });
});

app.post('/api/todos/:listId/items/:itemId/reject', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Freigaben zurücksetzen.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = state.hub.todoLists.find((l) => l.id === listId);
  const item = list?.items.find((it) => it.id === itemId);
  if (!list || !item) {
    res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
    return;
  }
  if (isIndividualMultiTask(item)) {
    const assignedIds = getTaskAssignedUserIds(item);
    const targetId =
      (body.profileId ? String(body.profileId).trim() : '') ||
      assignedIds.find((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval') ||
      '';
    if (targetId && item.completionsByUser?.[targetId]) {
      const nextMap = { ...item.completionsByUser };
      delete nextMap[targetId];
      item.completionsByUser = Object.keys(nextMap).length > 0 ? nextMap : undefined;
      setTaskReview(item, targetId, {
        status: 'rejected',
        at: new Date().toISOString(),
        byName: reviewerName(session.profile),
      });
      syncAggregateIndividualStatus(item);
    }
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards });
    return;
  }
  const completerId = item.completedByProfileId;
  if (completerId) {
    setTaskReview(item, completerId, {
      status: 'rejected',
      at: new Date().toISOString(),
      byName: reviewerName(session.profile),
    });
    // An open-to-all task stays with whoever has to redo it, so the feedback reaches that child
    const openToAll = getTaskAssignedUserIds(item).length === 0;
    if (openToAll) {
      item.assignedUserIds = [completerId];
      item.assignedToProfileId = completerId;
    }
    // Recurring duties go back to everyone at the next reset, another rejection restarts that period
    const recurring = item.recurrence === 'daily' || item.recurrence === 'weekly';
    if (recurring && (openToAll || item.temporaryAssignee?.profileId === completerId)) {
      item.temporaryAssignee = { profileId: completerId, since: todayDateIso() };
    }
  }
  item.done = false;
  item.status = 'open';
  item.completedAt = undefined;
  item.completedByProfileId = undefined;
  item.completedByName = undefined;
  state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
  broadcastHubChanged();
  res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards });
});

app.post('/api/todos/:listId/items/:itemId/reopen', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = state.hub.todoLists.find((l) => l.id === listId);
  const item = list?.items.find((it) => it.id === itemId);
  if (!list || !item) {
    res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
    return;
  }

  if (isIndividualMultiTask(item)) {
    const manager = isRewardsManager(session);
    const targetId =
      (manager && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
    if (!targetId) {
      if (!manager) {
        res.status(403).json({ ok: false, error: 'Forbidden: Profil erforderlich.' });
        return;
      }
      // Manager reopening entire task when no specific profileId given
      item.completionsByUser = undefined;
      item.reviews = undefined;
      syncAggregateIndividualStatus(item);
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();
      res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards });
      return;
    }
    const entry = item.completionsByUser?.[targetId];
    if (entry?.status === 'done' && !manager) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Bereits erledigte Aufgaben dürfen nur von Admin oder Eltern wieder geöffnet werden.',
      });
      return;
    }
    if (entry && item.completionsByUser) {
      const nextMap = { ...item.completionsByUser };
      delete nextMap[targetId];
      item.completionsByUser = Object.keys(nextMap).length > 0 ? nextMap : undefined;
      setTaskReview(item, targetId, null);
      syncAggregateIndividualStatus(item);
    }
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards });
    return;
  }

  const isCurrentlyDone = Boolean(item.done || item.status === 'done');
  if (isCurrentlyDone && !isRewardsManager(session)) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Bereits erledigte Aufgaben dürfen nur von Admin oder Eltern wieder geöffnet werden.',
    });
    return;
  }
  if (
    item.status === 'pending_approval' &&
    !isRewardsManager(session) &&
    item.completedByProfileId &&
    session.profile?.id &&
    item.completedByProfileId !== session.profile.id
  ) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur eigene ausstehende Freigaben dürfen zurückgezogen werden.',
    });
    return;
  }
  setTaskReview(item, item.completedByProfileId ?? '', null);
  item.done = false;
  item.status = 'open';
  item.completedAt = undefined;
  item.completedByProfileId = undefined;
  item.completedByName = undefined;
  item.approvedAt = undefined;
  item.approvedByProfileId = undefined;
  state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
  broadcastHubChanged();
  res.json({ ok: true, todoLists: state.hub.todoLists, rewards: state.rewards });
});

// Admin-only unfiltered list of ALL current To-Do lists & tasks (used by Admin Family Profile Editor)
app.get('/api/admin/todo-lists', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isStrictAdminSession(session)) {
    res.status(403).json({ ok: false, error: 'Forbidden: Nur Administratoren dürfen alle Aufgabenlisten abrufen.' });
    return;
  }
  const reset = resetRecurringTasksForToday(state.hub.todoLists);
  if (reset.changed) {
    state.hub = await saveHubData({ ...state.hub, todoLists: reset.lists });
  }
  res.json({ ok: true, todoLists: state.hub.todoLists });
});

app.post('/api/todos/seed-defaults', async (req, res) => {
  const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
  if (!isStrictAdminSession(session)) {
    res.status(403).json({ ok: false, error: 'Forbidden: Nur Administratoren dürfen Vorlagen mit Münzwerten importieren.' });
    return;
  }
  const body = (req.body ?? {}) as { listId?: string };
  const targetList =
    (body.listId ? state.hub.todoLists.find((l) => l.id === body.listId) : undefined) ??
    state.hub.todoLists[0];
  if (!targetList) {
    res.status(404).json({ ok: false, error: 'Keine Ziel-Liste vorhanden.' });
    return;
  }
  const existingTitles = new Set(targetList.items.map((it) => it.title.trim().toLowerCase()));
  const nowIso = new Date().toISOString();
  const today = todayDateIso();
  const added = DEFAULT_FAMILY_TASK_TEMPLATES.filter(
    (tpl) => !existingTitles.has(tpl.titleDe.trim().toLowerCase())
  ).map((tpl, idx) => ({
    id: `task-tpl-${tpl.id}-${Date.now()}-${idx}`,
    title: tpl.titleDe,
    done: false,
    status: 'open' as const,
    priority: tpl.points >= 20 ? ('high' as const) : ('normal' as const),
    category: tpl.category,
    points: tpl.points,
    recurrence: tpl.recurrence,
    ...(tpl.recurrenceDays ? { recurrenceDays: [...tpl.recurrenceDays] } : {}),
    requiresApproval: Boolean(tpl.requiresApproval),
    linkedChestId: tpl.linkedChestId,
    lastResetDate: today,
    createdAt: nowIso,
  }));
  targetList.items = [...targetList.items, ...added];
  state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
  broadcastHubChanged();
  res.json({ ok: true, addedCount: added.length, todoLists: state.hub.todoLists });
});

// ── Family Profiles CRUD & 4-Digit PIN Auth ──────────────────────────────────
app.get('/api/profiles', (_req, res) => {
  res.json({
    ok: true,
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.post('/api/profiles', async (req, res) => {
  const existing = state.hub.familyProfiles ?? [];
  if (existing.length > 0 && !requireAdminProfile(req, res)) return;
  const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
  const name = String(payload.name ?? '').trim();
  const displayName = String(payload.displayName ?? '').trim() || name;
  if (!name) {
    res.status(400).json({ ok: false, error: 'Profile name is required.' });
    return;
  }
  const session = extractRequestSession(req, existing, sessionAuth);
  const wantsTaskAssignment = Boolean(
    payload.syncTodoAssignments ||
      (Array.isArray(payload.assignedTaskIds) && payload.assignedTaskIds.length > 0) ||
      (Array.isArray(payload.assignedTodoListIds) && payload.assignedTodoListIds.length > 0)
  );
  if (wantsTaskAssignment && existing.length > 0 && !isStrictAdminSession(session)) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Administratoren dürfen Aufgaben oder Aufgabenlisten zuweisen.',
    });
    return;
  }
  const normName = name.toLowerCase();
  if (existing.some((p) => p.name.trim().toLowerCase() === normName)) {
    res.status(409).json({ ok: false, error: `A profile named "${name}" already exists.` });
    return;
  }

  let pinHash: string | undefined;
  if (typeof payload.pin === 'string' && payload.pin.trim() !== '') {
    if (!/^\d{4}$/.test(payload.pin.trim())) {
      res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
      return;
    }
    pinHash = hashProfilePin(payload.pin.trim());
  }

  const created: FamilyProfile = normalizeProfile({
    id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    displayName,
    avatar: payload.avatar ?? '',
    initials: payload.initials || deriveInitials(displayName),
    color: payload.color || '#06b6d4',
    role: payload.role ?? 'member',
    pinHash,
    permissions: payload.permissions,
    assignedCalendarIds: payload.assignedCalendarIds ?? [],
    assignedTimetableIds: payload.assignedTimetableIds ?? [],
    assignedTodoListIds: payload.assignedTodoListIds ?? [],
    mealWishes: payload.mealWishes ?? [],
    personalSettings: payload.personalSettings,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });

  const nextTodoLists =
    payload.syncTodoAssignments && Array.isArray(payload.assignedTaskIds)
      ? applyProfileTaskAssignments(state.hub.todoLists, created.id, payload.assignedTaskIds)
      : state.hub.todoLists;

  const persistedProfiles = await saveProfilesStore([...existing, created]);
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
    todoLists: nextTodoLists,
  });
  logEvent('info', 'profiles', `Created family profile "${created.displayName}" (${created.role})`);
  res.status(201).json({
    ok: true,
    profile: sanitizeProfileForClient(created),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    todoLists: state.hub.todoLists,
  });
});

app.put('/api/profiles/reorder', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = (req.body ?? {}) as { orderedIds?: unknown };
  if (!Array.isArray(body.orderedIds)) {
    res.status(400).json({ ok: false, error: 'orderedIds array is required.' });
    return;
  }
  const existing = state.hub.familyProfiles ?? [];
  const byId = new Map(existing.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const reordered: FamilyProfile[] = [];
  for (const rawId of body.orderedIds) {
    if (typeof rawId !== 'string') continue;
    const prof = byId.get(rawId);
    if (prof && !seen.has(rawId)) {
      reordered.push(prof);
      seen.add(rawId);
    }
  }
  for (const prof of existing) {
    if (!seen.has(prof.id)) {
      reordered.push(prof);
      seen.add(prof.id);
    }
  }
  const persistedProfiles = await saveProfilesStore(reordered);
  state.hub = {
    ...state.hub,
    familyProfiles: persistedProfiles,
  };
  logEvent('info', 'profiles', `Reordered ${persistedProfiles.length} family profiles`);
  res.json({
    ok: true,
    profiles: persistedProfiles.map(sanitizeProfileForClient),
  });
});

app.put('/api/profiles/:id', async (req, res) => {
  const { id } = req.params;
  const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);
  const actorIsStrictAdmin = isStrictAdminSession(session);
  const actorIsGodAdmin = session.isAdmin;

  if (!canManageTargetProfile(session.profile, actorIsGodAdmin, target)) {
    res.status(403).json({ ok: false, error: 'Forbidden: insufficient permissions to edit this profile.' });
    return;
  }

  // Strictly enforce Admin-only control over task list & individual task assignments
  const todoListIdsChanged =
    Array.isArray(payload.assignedTodoListIds) &&
    !sameStringList(payload.assignedTodoListIds, target.assignedTodoListIds ?? []);
  const wantsTaskSync = Boolean(payload.syncTodoAssignments || Array.isArray(payload.assignedTaskIds));
  if ((todoListIdsChanged || wantsTaskSync) && !actorIsStrictAdmin) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Administratoren dürfen Aufgabenlisten oder Aufgaben in Profilen zuweisen.',
    });
    return;
  }

  const name = String(payload.name ?? target.name).trim();
  const displayName = String(payload.displayName ?? target.displayName).trim() || name;
  if (!name) {
    res.status(400).json({ ok: false, error: 'Profile name is required.' });
    return;
  }
  const normName = name.toLowerCase();
  if (existing.some((p) => p.id !== id && p.name.trim().toLowerCase() === normName)) {
    res.status(409).json({ ok: false, error: `A profile named "${name}" already exists.` });
    return;
  }

  // Only Admin (God Mode) may change roles — and NEVER alter role when omitted from partial update payload
  const nextRole =
    actorIsGodAdmin && payload.role !== undefined ? payload.role : target.role;
  const adminCountAfter = existing.filter((p) => (p.id === id ? nextRole === 'admin' : p.role === 'admin')).length;
  if (adminCountAfter < 1) {
    res.status(400).json({ ok: false, error: 'Cannot downgrade the last Admin profile.' });
    return;
  }

  let nextPinHash = target.pinHash;
  if (payload.pin !== undefined) {
    const trimmedPin = String(payload.pin).trim();
    if (trimmedPin === '') {
      nextPinHash = undefined;
    } else if (!/^\d{4}$/.test(trimmedPin)) {
      res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
      return;
    } else {
      nextPinHash = hashProfilePin(trimmedPin);
    }
  }

  // Admin (God Mode) has full control; Parent editing a member can NEVER modify Admin-exclusive permissions or adminOverrides
  const mergedPermissions = actorIsGodAdmin
    ? (payload.permissions ?? target.permissions)
    : {
        ...(payload.permissions ?? target.permissions),
        canAccessAdmin: target.permissions.canAccessAdmin,
        canManageProfiles: target.permissions.canManageProfiles,
        canManageSettings: target.permissions.canManageSettings,
        canViewCameras: target.permissions.canViewCameras,
        allowedCameraIds: target.permissions.allowedCameraIds,
        canViewServices: target.permissions.canViewServices,
        canChangeOwnPin: target.permissions.canChangeOwnPin,
        canManageMembers: target.permissions.canManageMembers,
      };

  const enforcedAdminCals = target.adminOverrides?.enforcedCalendarIds ?? [];
  const enforcedAdminTodos = target.adminOverrides?.enforcedTodoListIds ?? [];
  const nextCals = actorIsGodAdmin
    ? (payload.assignedCalendarIds ?? target.assignedCalendarIds)
    : Array.from(new Set([...(payload.assignedCalendarIds ?? target.assignedCalendarIds), ...enforcedAdminCals]));
  const nextTodos = actorIsGodAdmin
    ? (payload.assignedTodoListIds ?? target.assignedTodoListIds)
    : Array.from(new Set([...(payload.assignedTodoListIds ?? target.assignedTodoListIds), ...enforcedAdminTodos]));

  const updated = normalizeProfile({
    ...target,
    name,
    displayName,
    avatar: payload.avatar !== undefined ? payload.avatar : target.avatar,
    initials: payload.initials !== undefined ? payload.initials : deriveInitials(displayName),
    color: payload.color ?? target.color,
    avatarImageUrl:
      payload.avatarImageUrl !== undefined ? payload.avatarImageUrl : target.avatarImageUrl,
    backgroundImageUrl:
      payload.backgroundImageUrl !== undefined ? payload.backgroundImageUrl : target.backgroundImageUrl,
    role: nextRole,
    pinHash: nextPinHash,
    permissions: mergedPermissions,
    assignedCalendarIds: nextCals,
    assignedTimetableIds: payload.assignedTimetableIds ?? target.assignedTimetableIds,
    assignedTodoListIds: nextTodos,
    mealWishes: payload.mealWishes ?? target.mealWishes,
    personalSettings:
      payload.personalSettings !== undefined ? payload.personalSettings : target.personalSettings,
    adminOverrides: actorIsGodAdmin
      ? (payload.adminOverrides !== undefined ? payload.adminOverrides : target.adminOverrides)
      : target.adminOverrides,
    parentOverrides:
      payload.parentOverrides !== undefined ? payload.parentOverrides : target.parentOverrides,
    userPreferences:
      payload.userPreferences !== undefined ? payload.userPreferences : target.userPreferences,
    createdAt: target.createdAt,
    updatedAt: new Date().toISOString(),
  });

  const nextTodoLists =
    actorIsStrictAdmin && payload.syncTodoAssignments && Array.isArray(payload.assignedTaskIds)
      ? applyProfileTaskAssignments(state.hub.todoLists, id, payload.assignedTaskIds)
      : state.hub.todoLists;

  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
    todoLists: nextTodoLists,
  });
  if (nextPinHash !== target.pinHash) await endSessionsAfterPinChange(req, id);
  logEvent('info', 'profiles', `Updated family profile "${updated.displayName}" (${updated.role})`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    todoLists: state.hub.todoLists,
  });
});

// Self-service personal settings update (Spotify, YouTube, start transit stop, meal wishes, to-do lists, userPreferences)
// Strictly enforces Admin precedence: cannot modify permissions, adminOverrides, or disable Admin-enforced modules/lists.
app.patch('/api/profiles/:id/personal', async (req, res) => {
  const { id } = req.params;
  const existingForAuth = state.hub.familyProfiles ?? [];
  const personalSession = extractRequestSession(req, existingForAuth, sessionAuth);
  const canEditPersonal =
    personalSession.isAdmin ||
    Boolean(personalSession.profile && personalSession.profile.id === id);
  if (!canEditPersonal) {
    res.status(403).json({ ok: false, error: 'Forbidden: cannot modify another profile.' });
    return;
  }
  const body = (req.body ?? {}) as {
    personalSettings?: FamilyProfile['personalSettings'];
    mealWishes?: string[];
    assignedTodoListIds?: string[];
    userPreferences?: FamilyProfile['userPreferences'];
    pin?: string;
  };
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);

  // Optional self-service PIN change — ONLY allowed if Admin delegated `canChangeOwnPin` or Admin session
  let nextPinHash = target.pinHash;
  if (body.pin !== undefined) {
    if (!session.isAdmin && !target.permissions.canChangeOwnPin) {
      res.status(403).json({ ok: false, error: 'PIN change is not delegated for this profile.' });
      return;
    }
    const trimmedPin = String(body.pin).trim();
    // Otherwise anyone could pick a PIN-less parent/admin profile, set a PIN and gain its rights
    if (trimmedPin && !session.isAdmin && needsPinForElevatedRights(target.role, Boolean(target.pinHash))) {
      res.status(403).json({ ok: false, error: 'The first PIN of this profile must be set by an admin.' });
      return;
    }
    if (trimmedPin === '') {
      nextPinHash = undefined;
    } else if (!/^\d{4}$/.test(trimmedPin)) {
      res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
      return;
    } else {
      nextPinHash = hashProfilePin(trimmedPin);
    }
  }

  // Non-admins may NOT manipulate their assigned task lists via self-service PATCH
  if (
    Array.isArray(body.assignedTodoListIds) &&
    !isStrictAdminSession(session) &&
    !sameStringList(body.assignedTodoListIds, target.assignedTodoListIds ?? [])
  ) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Administratoren dürfen zugewiesene Aufgabenlisten ändern.',
    });
    return;
  }

  // Always preserve Admin & Parent enforced to-do lists
  const enforcedTodos = [
    ...(target.adminOverrides?.enforcedTodoListIds ?? []),
    ...(target.role === 'member' ? (target.parentOverrides?.enforcedTodoListIds ?? []) : []),
  ];
  const nextTodoIds =
    Array.isArray(body.assignedTodoListIds) && isStrictAdminSession(session)
      ? Array.from(new Set([...body.assignedTodoListIds, ...enforcedTodos].filter(Boolean)))
      : target.assignedTodoListIds;

  // Clamp userPreferences strictly within Admin & Parent allowed, non-enforced modules
  const nextUserPreferences =
    body.userPreferences !== undefined
      ? clampUserPreferences(target, body.userPreferences)
      : target.userPreferences;

  const existingPersonal = target.personalSettings ?? {};
  const incomingPersonal = body.personalSettings;
  const mergedPersonalSettings =
    incomingPersonal !== undefined
      ? {
          ...existingPersonal,
          ...incomingPersonal,
          // Preserve server-side secrets & OAuth tokens unless explicitly supplied
          spotifyClientSecret:
            typeof incomingPersonal.spotifyClientSecret === 'string' &&
            incomingPersonal.spotifyClientSecret.trim().length > 0
              ? incomingPersonal.spotifyClientSecret.trim()
              : existingPersonal.spotifyClientSecret,
          spotifyAccessToken:
            typeof incomingPersonal.spotifyAccessToken === 'string' &&
            incomingPersonal.spotifyAccessToken.trim().length > 0
              ? incomingPersonal.spotifyAccessToken.trim()
              : existingPersonal.spotifyAccessToken,
          spotifyRefreshToken:
            typeof incomingPersonal.spotifyRefreshToken === 'string' &&
            incomingPersonal.spotifyRefreshToken.trim().length > 0
              ? incomingPersonal.spotifyRefreshToken.trim()
              : existingPersonal.spotifyRefreshToken,
          spotifyTokenExpiry:
            typeof incomingPersonal.spotifyTokenExpiry === 'number'
              ? incomingPersonal.spotifyTokenExpiry
              : existingPersonal.spotifyTokenExpiry,
          spotifyDisplayName:
            typeof incomingPersonal.spotifyDisplayName === 'string' &&
            incomingPersonal.spotifyDisplayName.trim().length > 0
              ? incomingPersonal.spotifyDisplayName.trim()
              : existingPersonal.spotifyDisplayName,
        }
      : target.personalSettings;

  const updated = normalizeProfile({
    ...target,
    pinHash: nextPinHash,
    mealWishes: Array.isArray(body.mealWishes) ? body.mealWishes : target.mealWishes,
    assignedTodoListIds: nextTodoIds,
    personalSettings: mergedPersonalSettings,
    adminOverrides: target.adminOverrides,
    parentOverrides: target.parentOverrides,
    userPreferences: nextUserPreferences,
    createdAt: target.createdAt,
    updatedAt: new Date().toISOString(),
  });

  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });
  if (nextPinHash !== target.pinHash) await endSessionsAfterPinChange(req, id);
  logEvent('info', 'profiles', `Updated personal settings for "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const { id } = req.params;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }
  const remaining = existing.filter((p) => p.id !== id);
  if (!remaining.some((p) => p.role === 'admin')) {
    res.status(400).json({ ok: false, error: 'Cannot delete the last Admin/Parent profile.' });
    return;
  }

  const persistedRemaining = await saveProfilesStore(remaining);
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedRemaining,
  });
  await removeProfileBackgroundFiles(id);
  await removeProfileAvatarFiles(id);
  await profileSessions.revokeProfile(id);
  if (state.settings.dashboardPrefs?.activeProfileId === id) {
    state.settings = await saveSettings({
      ...state.settings,
      dashboardPrefs: {
        ...state.settings.dashboardPrefs,
        activeProfileId: undefined,
      },
    });
  }
  logEvent('info', 'profiles', `Deleted family profile "${target.displayName}"`);
  res.json({
    ok: true,
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

// ── Per-Profile Background Photo Storage & RBAC Endpoints ───────────────────
app.get('/api/profile-backgrounds/:filename', async (req, res) => {
  const filename = String(req.params.filename ?? '');
  if (!/^bg-[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
    res.status(400).json({ ok: false, error: 'Invalid filename.' });
    return;
  }
  const fullPath = path.resolve(PROFILE_BG_DIR, filename);
  if (!fullPath.startsWith(PROFILE_BG_DIR + path.sep)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  try {
    await fs.promises.access(fullPath, fs.constants.R_OK);
    const ext = path.extname(filename).toLowerCase();
    const contentType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(fullPath);
  } catch {
    res.status(404).json({ ok: false, error: 'Background photo not found.' });
  }
});

app.post('/api/profiles/:id/background', express.json({ limit: '5mb' }), async (req, res) => {
  const { id } = req.params;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);
  const actorIsGodAdmin = session.isAdmin;
  const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
  if (!actorIsGodAdmin && !actorIsSelf) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Hintergrundfoto ändern.',
    });
    return;
  }

  const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(rawDataUrl);
  if (!match) {
    res.status(400).json({ ok: false, error: 'Ungültiges Bildformat. Erlaubt sind JPG, PNG oder WebP.' });
    return;
  }

  const mime = match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (!buf.length || buf.length > MAX_PROFILE_BG_BYTES) {
    res.status(400).json({ ok: false, error: 'Bild ist zu groß (maximal 3 MB).' });
    return;
  }

  const verified = detectImageExtension(mime, buf);
  if (!verified) {
    res.status(400).json({ ok: false, error: 'Bilddatei ist beschädigt oder entspricht nicht JPG/PNG/WebP.' });
    return;
  }

  await fs.promises.mkdir(PROFILE_BG_DIR, { recursive: true });
  await removeProfileBackgroundFiles(id);
  const filename = `${safeProfileBgKey(id)}.${verified.ext}`;
  const fullPath = path.join(PROFILE_BG_DIR, filename);
  await fs.promises.writeFile(fullPath, buf);

  const backgroundImageUrl = `/api/profile-backgrounds/${filename}?v=${Date.now()}`;
  const updated = normalizeProfile({
    ...target,
    backgroundImageUrl,
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Updated background photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id/background', async (req, res) => {
  const { id } = req.params;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);
  const actorIsGodAdmin = session.isAdmin;
  const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
  if (!actorIsGodAdmin && !actorIsSelf) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Hintergrundfoto entfernen.',
    });
    return;
  }

  await removeProfileBackgroundFiles(id);
  const updated = normalizeProfile({
    ...target,
    backgroundImageUrl: undefined,
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Removed background photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

// ── Per-Profile Circular Avatar Photo Storage & RBAC Endpoints ──────────────
app.get('/api/profile-avatars/:filename', async (req, res) => {
  const filename = String(req.params.filename ?? '');
  if (!/^avatar-[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
    res.status(400).json({ ok: false, error: 'Invalid filename.' });
    return;
  }
  const fullPath = path.resolve(PROFILE_AVATAR_DIR, filename);
  if (!fullPath.startsWith(PROFILE_AVATAR_DIR + path.sep)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  try {
    await fs.promises.access(fullPath, fs.constants.R_OK);
    const ext = path.extname(filename).toLowerCase();
    const contentType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(fullPath);
  } catch {
    res.status(404).json({ ok: false, error: 'Profile avatar photo not found.' });
  }
});

app.post('/api/profiles/:id/avatar', express.json({ limit: '5mb' }), async (req, res) => {
  const { id } = req.params;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);
  const actorIsGodAdmin = session.isAdmin;
  const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
  if (!actorIsGodAdmin && !actorIsSelf) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Profilfoto ändern.',
    });
    return;
  }

  const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(rawDataUrl);
  if (!match) {
    res.status(400).json({ ok: false, error: 'Ungültiges Bildformat. Erlaubt sind JPG, PNG oder WebP.' });
    return;
  }

  const mime = match[1].toLowerCase();
  const buf = Buffer.from(match[2], 'base64');
  if (!buf.length || buf.length > MAX_PROFILE_BG_BYTES) {
    res.status(400).json({ ok: false, error: 'Bild ist zu groß (maximal 3 MB).' });
    return;
  }

  const verified = detectImageExtension(mime, buf);
  if (!verified) {
    res.status(400).json({ ok: false, error: 'Bilddatei ist beschädigt oder entspricht nicht JPG/PNG/WebP.' });
    return;
  }

  await fs.promises.mkdir(PROFILE_AVATAR_DIR, { recursive: true });
  await removeProfileAvatarFiles(id);
  const filename = `${safeProfileAvatarKey(id)}.${verified.ext}`;
  const fullPath = path.join(PROFILE_AVATAR_DIR, filename);
  await fs.promises.writeFile(fullPath, buf);

  const avatarImageUrl = `/api/profile-avatars/${filename}?v=${Date.now()}`;
  const updated = normalizeProfile({
    ...target,
    avatarImageUrl,
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Updated circular avatar photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id/avatar', async (req, res) => {
  const { id } = req.params;
  const existing = state.hub.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, sessionAuth);
  const actorIsGodAdmin = session.isAdmin;
  const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
  if (!actorIsGodAdmin && !actorIsSelf) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Profilfoto entfernen.',
    });
    return;
  }

  await removeProfileAvatarFiles(id);
  const updated = normalizeProfile({
    ...target,
    avatarImageUrl: undefined,
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  state.hub = await saveHubData({
    ...state.hub,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Removed circular avatar photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.post('/api/profiles/:id/verify-pin', async (req, res) => {
  const { id } = req.params;
  const { pin } = (req.body ?? {}) as { pin?: string };
  const target = (state.hub.familyProfiles ?? []).find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }
  if (!target.pinHash) {
    res.json({ ok: true });
    return;
  }
  const locked = pinGuard.retryAfterSeconds(id);
  if (locked > 0) {
    res.setHeader('Retry-After', String(locked));
    res.status(429).json({ ok: false, code: 'pin_locked', error: 'Too many wrong PINs. Try again later.' });
    return;
  }
  if (!(await checkProfilePin(id, String(pin ?? '').trim()))) {
    res.status(401).json({ ok: false, error: 'Invalid 4-digit PIN.' });
    return;
  }
  res.json({ ok: true });
});

// ── Chefkoch & Bring! Shopping Sync ──────────────────────────────────────────
app.get('/api/recipes/chefkoch/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
  const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
  const result = await searchChefkochRecipes(q, {
    limit: Number.isFinite(limit) ? limit : undefined,
    offset: Number.isFinite(offset) ? offset : undefined,
  });
  res.json(result);
});

app.get('/api/recipes/chefkoch/preview', async (req, res) => {
  const urlOrId =
    typeof req.query.url === 'string'
      ? req.query.url
      : typeof req.query.id === 'string'
        ? req.query.id
        : '';
  const result = await importChefkochRecipe(urlOrId);
  res.json(result);
});

app.post('/api/recipes/chefkoch/import', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
    res.status(403).json({ ok: false, error: 'Forbidden: no permission to import recipes.' });
    return;
  }
  const { url, saveToBook = true } = (req.body ?? {}) as { url?: string; saveToBook?: boolean };
  const result = await importChefkochRecipe(url ?? '');
  if (!result.ok || !result.recipe) {
    res.json(result);
    return;
  }

  // Immediately persist imported Chefkoch recipe as a full standalone local record in `data/recipes.json`
  if (saveToBook !== false) {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);

    const importedUrl = (result.recipe.url ?? '').trim();
    const existingMatch = state.recipes.find(
      (r) =>
        (importedUrl && (r.sourceUrl === importedUrl || r.url === importedUrl)) ||
        r.title.trim().toLowerCase() === result.recipe!.title.trim().toLowerCase()
    );

    const savedRecord = cleanRecipeRecord({
      ...(existingMatch ? { id: existingMatch.id, createdAt: existingMatch.createdAt } : {}),
      title: result.recipe.title,
      sourceType: 'chefkoch',
      sourceUrl: importedUrl || undefined,
      url: importedUrl || undefined,
      ingredients: mergeDuplicateIngredients(result.recipe.ingredients ?? []),
      instructions: result.recipe.instructions ?? '',
      servings: result.recipe.servings,
      prepTime: result.recipe.prepTime,
      imageUrl: result.recipe.imageUrl,
      createdByProfileId: existingMatch?.createdByProfileId ?? session.profile?.id,
      createdByName: existingMatch?.createdByName ?? creatorName,
      updatedAt: new Date().toISOString(),
    });

    const nextList = existingMatch
      ? state.recipes.map((r) => (r.id === existingMatch.id ? savedRecord : r))
      : [savedRecord, ...state.recipes];

    state.recipes = await saveRecipesStore(nextList);
    state.hub = await saveHubData({
      ...state.hub,
      savedRecipes: state.recipes,
    });

    res.json({
      ok: true,
      recipe: {
        ...result.recipe,
        id: savedRecord.id,
        ingredients: savedRecord.ingredients,
        structuredIngredients: savedRecord.structuredIngredients,
        instructions: savedRecord.instructions,
        servings: savedRecord.servings,
      },
      savedRecipe: savedRecord,
      recipes: state.recipes,
    });
    return;
  }

  res.json(result);
});

app.post('/api/bring/lists', async (req, res) => {
  // Accepts raw credentials and persists tokens -> admin only
  if (!requireAdminProfile(req, res)) return;
  const { email, password, accessToken, refreshToken, userUuid } = (req.body ?? {}) as {
    email?: string;
    password?: string;
    accessToken?: string;
    refreshToken?: string;
    userUuid?: string;
  };
  // Only persist tokens when the request used the stored credentials (not ad-hoc test credentials)
  const usedStoredCredentials = !email && !password && !accessToken && !refreshToken && !userUuid;
  const result = await withBringSession(async () => {
    const listed = await listBringLists({
      email: email ?? state.settings.bring.email,
      password: password ?? state.settings.bring.password,
      accessToken: accessToken ?? state.settings.bring.accessToken,
      refreshToken: refreshToken ?? state.settings.bring.refreshToken,
      userUuid: userUuid ?? state.settings.bring.userUuid,
    });
    if (usedStoredCredentials) await persistBringAuthIfChanged(listed.auth);
    return listed;
  });
  if (
    !usedStoredCredentials &&
    result.ok &&
    result.auth &&
    (result.auth.access_token !== state.settings.bring.accessToken ||
      (result.auth.refresh_token && result.auth.refresh_token !== state.settings.bring.refreshToken))
  ) {
    state.settings = await saveSettings({
      ...state.settings,
      bring: {
        ...state.settings.bring,
        accessToken: result.auth.access_token,
        refreshToken: result.auth.refresh_token || state.settings.bring.refreshToken,
        userUuid: result.auth.uuid || state.settings.bring.userUuid,
      },
    });
  }
  if (!result.ok) reportBringSyncOutcome('list lookup', false, result.error);
  res.json({ ok: result.ok, lists: result.lists, error: result.error });
});

app.post('/api/bring/connect', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = (req.body ?? {}) as {
    authProvider?: 'email' | 'apple' | 'google' | 'facebook' | 'token';
    email?: string;
    password?: string;
    accessToken?: string;
    refreshToken?: string;
    userUuid?: string;
    listUuid?: string;
    listName?: string;
  };
  const creds = {
    email: body.email?.trim() || state.settings.bring.email,
    password: body.password ?? (body.accessToken ? '' : state.settings.bring.password),
    accessToken: body.accessToken?.trim() || (body.password ? '' : state.settings.bring.accessToken),
    refreshToken: body.refreshToken?.trim() || (body.password ? '' : state.settings.bring.refreshToken),
    userUuid: body.userUuid?.trim() || (body.password ? '' : state.settings.bring.userUuid),
  };

  const result = await listBringLists(creds);
  if (!result.ok || !result.auth) {
    // Stored credentials may have been refreshed before the failure; a single-use token must not get lost
    if (!body.password && !body.accessToken && !body.refreshToken) {
      await persistBringAuthIfChanged(result.auth);
    }
    res.json({ ok: false, lists: [], error: result.error || 'Bring! Anmeldung fehlgeschlagen.' });
    return;
  }

  const pickedList =
    result.lists.find((l) => l.listUuid === body.listUuid) ??
    result.lists.find((l) => l.listUuid === state.settings.bring.listUuid) ??
    result.lists[0];

  const nextBring = {
    ...state.settings.bring,
    enabled: true,
    authProvider: body.authProvider ?? state.settings.bring.authProvider ?? 'email',
    email: body.email?.trim() || result.auth.email || state.settings.bring.email || '',
    password: body.password !== undefined ? body.password : creds.password || '',
    accessToken: result.auth.access_token,
    refreshToken: result.auth.refresh_token || creds.refreshToken || '',
    userUuid: result.auth.uuid,
    listUuid: pickedList?.listUuid ?? body.listUuid ?? result.auth.bringListUUID ?? '',
    listName: pickedList?.name ?? body.listName ?? '',
  };

  state.settings = await saveSettings({ ...state.settings, bring: nextBring });
  logEvent('info', 'bring', `Connected Bring! (${nextBring.authProvider}) -> list "${nextBring.listName || nextBring.listUuid}"`);
  reportBringSyncOutcome('connect', true);
  res.json({
    ok: true,
    lists: result.lists,
    bring: state.settings.bring,
    connected: isBringConnected(state.settings.bring),
  });
});

app.post('/api/bring/disconnect', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  state.settings = await saveSettings({
    ...state.settings,
    bring: {
      enabled: false,
      email: '',
      password: '',
      authProvider: undefined,
      accessToken: '',
      refreshToken: '',
      userUuid: '',
      listUuid: '',
      listName: '',
    },
  });
  logEvent('info', 'bring', 'Disconnected Bring! account');
  res.json({ ok: true, bring: state.settings.bring, connected: false });
});

app.post('/api/bring/reconcile', async (req, res) => {
  if (!requireShoppingEditor(req, res)) return;
  // The household list comes from the admin settings only; a `listUuid` in the body is ignored
  const result = await runBringAutoReconcile();
  res.json({ ...result, pantry: state.inventory });
});

// ── Admin view of another Bring! list ────────────────────────────────────────
// Works on Bring! directly: never touches the household shopping list, inventory or `settings.bring.listUuid`.

app.get('/api/bring/lists', async (req, res) => {
  if (!requireBringViewer(req, res, 'read')) return;
  const result = await withBringSession(async () => {
    if (!isBringConnected(state.settings.bring)) {
      return { ok: false, lists: [], error: 'Bring! ist nicht verbunden.' };
    }
    const listed = await listBringLists(state.settings.bring);
    await persistBringAuthIfChanged(listed.auth);
    if (!listed.ok) reportBringSyncOutcome('list lookup', false, listed.error);
    return listed;
  });
  res.json({ ok: result.ok, lists: result.lists, error: result.error });
});

function readBringItemName(body: unknown): string {
  const name = (body as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' ? name.trim() : '';
}

app.get('/api/bring/lists/:listUuid/items', async (req, res) => {
  if (!requireBringViewer(req, res, 'read')) return;
  const result = await withBringViewList(req.params.listUuid, 'list view', fetchBringListItems);
  res.json({ ok: result.ok, items: 'purchase' in result ? result.purchase : [], error: result.error });
});

app.post('/api/bring/lists/:listUuid/items', async (req, res) => {
  if (!requireBringViewer(req, res, 'write')) return;
  const { items } = (req.body ?? {}) as { items?: Array<{ name?: unknown; quantity?: unknown }> };
  const clean = (Array.isArray(items) ? items : []).flatMap((item) => {
    const name = readBringItemName(item);
    return name ? [{ name, quantity: typeof item.quantity === 'string' ? item.quantity : undefined }] : [];
  });
  const result = await withBringViewList(req.params.listUuid, 'list add', (cfg) => sendItemsToBring(cfg, clean));
  res.json({ ok: result.ok, error: result.error });
});

app.post('/api/bring/lists/:listUuid/check', async (req, res) => {
  if (!requireBringViewer(req, res, 'write')) return;
  const name = readBringItemName(req.body);
  if (!name) return void res.status(400).json({ ok: false, error: 'Item name is required.' });
  const result = await withBringViewList(req.params.listUuid, 'list check-off', (cfg) =>
    removeItemsFromBring(cfg, [name], 'recently')
  );
  res.json({ ok: result.ok, error: result.error });
});

app.delete('/api/bring/lists/:listUuid/items', async (req, res) => {
  if (!requireBringViewer(req, res, 'write')) return;
  const name = readBringItemName(req.body);
  if (!name) return void res.status(400).json({ ok: false, error: 'Item name is required.' });
  const result = await withBringViewList(req.params.listUuid, 'list delete', (cfg) =>
    removeItemsFromBring(cfg, [name])
  );
  res.json({ ok: result.ok, error: result.error });
});

// ── Children's shopping suggestions ──────────────────────────────────────────
app.use(
  createShoppingSuggestionsRouter({
    getProfiles: () => state.hub.familyProfiles ?? [],
    sessionAuth,
    addToHouseholdList: addApprovedItemToHouseholdList,
    notifyChanged: broadcastHubChanged,
  })
);

// ── Household Pantry / Inventory API (`data/inventory.json`, 3-role protected, Guest denied) ──

app.get('/api/inventory', (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  res.json({ ok: true, items: state.inventory });
});

app.post('/api/inventory', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').PantryItem>;
  const name = String(body.name ?? '').trim();
  if (!name) {
    res.status(400).json({ ok: false, error: 'Item name is required.' });
    return;
  }
  const item = cleanPantryItem({
    ...body,
    name,
    createdByProfileId: session.profile?.id ?? (session.isAdmin ? 'admin' : undefined),
    createdByName:
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined),
  });
  state.inventory = await saveInventoryStore([item, ...state.inventory]);
  res.status(201).json({ ok: true, item, items: state.inventory });
});

app.put('/api/inventory/:id', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const { id } = req.params;
  const target = state.inventory.find((x) => x.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Inventory item not found.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').PantryItem> & {
    extendDays?: number;
  };
  let nextLastPurchasedAt = body.lastPurchasedAt ?? target.lastPurchasedAt;
  if (typeof body.extendDays === 'number' && body.extendDays > 0) {
    const redDays =
      target.shelfLifeClass === 'fresh_5d'
        ? 5
        : target.shelfLifeClass === 'chilled_14d'
          ? 14
          : target.shelfLifeClass === 'eggs_28d'
            ? 28
            : 0;
    const nowMs = Date.now();
    const curMs = Date.parse(target.lastPurchasedAt) || nowMs;
    const shifted = curMs + body.extendDays * 86_400_000;
    const minFreshMs = redDays > 0 ? nowMs - Math.max(0, redDays - body.extendDays) * 86_400_000 : nowMs;
    nextLastPurchasedAt = new Date(Math.min(nowMs, Math.max(shifted, minFreshMs))).toISOString();
  }

  const updated = cleanPantryItem({
    ...target,
    ...body,
    id: target.id,
    lastPurchasedAt: nextLastPurchasedAt,
    updatedAt: new Date().toISOString(),
  });
  state.inventory = await saveInventoryStore(
    state.inventory.map((x) => (x.id === id ? updated : x))
  );
  res.json({ ok: true, item: updated, items: state.inventory });
});

app.delete('/api/inventory/:id', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const { id } = req.params;
  state.inventory = await saveInventoryStore(state.inventory.filter((x) => x.id !== id));
  res.json({ ok: true, items: state.inventory });
});

app.post('/api/inventory/import-basics', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const { nextItems, addedCount } = importKitchenBasicsIntoPantry(
    state.inventory,
    creatorName,
    session.profile?.id
  );
  state.inventory = await saveInventoryStore(nextItems);
  // Also populate self-learning Product Catalog with Kitchen Basics
  const learned = learnProductsIntoCatalog(
    state.productCatalog,
    KITCHEN_BASICS_PRESET.map((p) => ({
      name: p.name ?? '',
      defaultUnit: p.unit,
      defaultLocation: p.location,
      defaultShelfLifeClass: p.shelfLifeClass,
      trackingMode: p.trackingMode,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    }))
  );
  if (learned.addedCount > 0) {
    state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
  }
  res.json({ ok: true, addedCount, items: state.inventory, catalog: state.productCatalog });
});

app.post('/api/inventory/book', async (req, res) => {
  // Booking purchases is part of checking off the shopping list -> shopping editors may book too
  const session = requireInventoryWrite(req, res, ['shopping']);
  if (!session) return;
  const body = (req.body ?? {}) as {
    items?: Array<{ name: string; quantity?: string }>;
  };
  const list = Array.isArray(body.items) ? body.items : [];
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const learned = learnProductsIntoCatalog(
    state.productCatalog,
    list.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    }))
  );
  if (learned.addedCount > 0) {
    state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
  }
  const { nextItems, bookedCount } = bookPurchasesIntoPantry(
    state.inventory,
    list.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    })),
    state.productCatalog
  );
  state.inventory = await saveInventoryStore(nextItems);
  res.json({ ok: true, bookedCount, items: state.inventory });
});

// ── Self-Learning Shopping Product Catalog API (`data/productCatalog.json`) ──

app.get('/api/catalog', (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.shopping && !eff.visible.inventory) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  res.json({ ok: true, entries: state.productCatalog });
});

app.post('/api/catalog', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').ProductCatalogEntry>;
  const rawName = String(body.name ?? '').trim();
  if (!rawName) {
    res.status(400).json({ ok: false, error: 'Product name is required.' });
    return;
  }
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const created = cleanCatalogEntry({
    ...body,
    name: rawName,
    createdByProfileId: session.profile?.id,
    createdByName: creatorName,
    updatedAt: new Date().toISOString(),
  });
  const exists = state.productCatalog.find((e) => e.normalizedKey === created.normalizedKey);
  const nextList = exists
    ? state.productCatalog.map((e) => (e.id === exists.id ? { ...created, id: exists.id } : e))
    : [created, ...state.productCatalog];
  state.productCatalog = await saveProductCatalogStore(nextList);
  res.status(201).json({ ok: true, entry: created, entries: state.productCatalog });
});

app.put('/api/catalog/:id', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const { id } = req.params;
  const target = state.productCatalog.find((e) => e.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Catalog entry not found.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').ProductCatalogEntry>;
  const updated = cleanCatalogEntry({
    ...target,
    ...body,
    id: target.id,
    updatedAt: new Date().toISOString(),
  });
  state.productCatalog = await saveProductCatalogStore(
    state.productCatalog.map((e) => (e.id === id ? updated : e))
  );
  res.json({ ok: true, entry: updated, entries: state.productCatalog });
});

app.delete('/api/catalog/:id', async (req, res) => {
  const session = requireInventoryWrite(req, res);
  if (!session) return;
  const { id } = req.params;
  state.productCatalog = await saveProductCatalogStore(
    state.productCatalog.filter((e) => e.id !== id)
  );
  res.json({ ok: true, entries: state.productCatalog });
});

app.post('/api/inventory/consume-recipe', async (req, res) => {
  // Cooking a recipe consumes stock -> meal editors may consume too
  const session = requireInventoryWrite(req, res, ['meals']);
  if (!session) return;
  const body = (req.body ?? {}) as {
    ingredients?: string[];
    portionFactor?: number;
  };
  const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
  const portionFactor = Number(body.portionFactor ?? 1);
  const { nextItems, deductedCount, deductedDetails } = deductRecipeIngredientsFromPantry(
    state.inventory,
    ingredients,
    portionFactor,
    state.productCatalog
  );
  state.inventory = await saveInventoryStore(nextItems);
  res.json({ ok: true, deductedCount, deductedDetails, items: state.inventory });
});

// Live recipe list from `data/recipes.json` with automatic Pantry stock evaluation (`complete` | `partial` | `missing`)
app.get('/api/recipes', (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  const recipes = state.recipes.map((rec) => {
    const match = evaluateRecipeAgainstPantry(rec.ingredients ?? [], state.inventory, 1);
    return {
      ...rec,
      stockStatus: match.stockStatus,
      matchedCount: match.matchedCount,
      totalCount: match.totalCount,
      missingIngredients: match.missingIngredients,
    };
  });
  res.json({ ok: true, recipes });
});

// Persistent Recipe Edit (`PUT /api/recipes/:id`) in `data/recipes.json` with normalizedKey recalculation & mealCalendar sync
app.put('/api/recipes/:id', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }

  const { id } = req.params;
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').MealRecipe>;
  const title = String(body.title ?? '').trim();
  if (!title) {
    res.status(400).json({ ok: false, error: 'Recipe title is required.' });
    return;
  }

  const prevRecipe = state.recipes.find((r) => r.id === id);
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const updatedRecipe = cleanRecipeRecord({
    ...(prevRecipe ?? {}),
    ...body,
    id,
    title,
    ingredients: Array.isArray(body.ingredients) ? body.ingredients : (prevRecipe?.ingredients ?? []),
    instructions: body.instructions !== undefined ? body.instructions : (prevRecipe?.instructions ?? ''),
    createdByProfileId: prevRecipe?.createdByProfileId ?? session.profile?.id,
    createdByName: prevRecipe?.createdByName ?? creatorName,
    createdAt: prevRecipe?.createdAt,
    updatedAt: new Date().toISOString(),
  });

  const nextSavedRecipes = prevRecipe
    ? state.recipes.map((r) => (r.id === id ? updatedRecipe : r))
    : [updatedRecipe, ...state.recipes];

  // Also synchronize any embedded copy of this recipe in `mealCalendar` so removed ingredients never reappear
  const nextMealCalendar: NonNullable<HubData['mealCalendar']> = {};
  for (const [dateKey, entry] of Object.entries(state.hub.mealCalendar ?? {})) {
    let slotMatched = false;
    const nextRecipes = entry.recipes ? { ...entry.recipes } : undefined;
    const nextEntry = { ...entry };
    for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
      const slotRec = nextRecipes?.[slot];
      const matchesById = slotRec?.id === id;
      const matchesByOldTitle =
        prevRecipe &&
        ((slotRec?.title && slotRec.title.toLowerCase() === prevRecipe.title.toLowerCase()) ||
          (entry[slot] && entry[slot].toLowerCase() === prevRecipe.title.toLowerCase()));
      if (matchesById || matchesByOldTitle) {
        slotMatched = true;
        nextEntry[slot] = updatedRecipe.title;
        if (nextRecipes) nextRecipes[slot] = updatedRecipe;
      }
    }
    nextMealCalendar[dateKey] = slotMatched
      ? {
          ...nextEntry,
          ingredients: [...updatedRecipe.ingredients],
          ...(nextRecipes ? { recipes: nextRecipes } : {}),
        }
      : entry;
  }

  state.recipes = await saveRecipesStore(nextSavedRecipes);
  state.hub = await saveHubData({
    ...state.hub,
    savedRecipes: state.recipes,
    mealCalendar: nextMealCalendar,
  });

  res.json({
    ok: true,
    recipe: updatedRecipe,
    recipes: state.recipes,
    mealCalendar: state.hub.mealCalendar,
  });
});

// Persistent Recipe Delete (`DELETE /api/recipes/:id`) from `data/recipes.json`
app.delete('/api/recipes/:id', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  const { id } = req.params;
  state.recipes = await saveRecipesStore(state.recipes.filter((r) => r.id !== id));
  state.hub = await saveHubData({
    ...state.hub,
    savedRecipes: state.recipes,
  });
  res.json({ ok: true, recipes: state.recipes });
});

// Transfer ONLY missing recipe ingredient differences to OneHome shopping list + Product Catalog + Bring!
app.post('/api/shopping-list/from-recipe', async (req, res) => {
  const profiles = state.hub.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, sessionAuth);
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.shopping || !canEditDomain(session.profile, session.isAdmin, 'shopping')) {
    res.status(403).json({ ok: false, error: 'Forbidden: shopping edit permission required.' });
    return;
  }
  const body = (req.body ?? {}) as {
    ingredients?: string[];
    portionFactor?: number;
    selectedItems?: Array<{ name: string; quantity?: string }>;
  };
  const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
  const portionFactor = Number(body.portionFactor ?? 1);
  const targetList = Array.isArray(body.selectedItems)
    ? body.selectedItems.map((s) => ({
        name: String(s.name ?? '').trim(),
        quantity: s.quantity ? String(s.quantity).trim() : undefined,
      }))
    : evaluateRecipeAgainstPantry(ingredients, state.inventory, portionFactor).missingIngredients;

  if (targetList.length === 0) {
    res.json({
      ok: true,
      addedCount: 0,
      shoppingList: state.hub.shoppingList,
    });
    return;
  }

  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const existingOpen = new Set(
    (state.hub.shoppingList ?? [])
      .filter((i) => !i.checked)
      .map((i) => i.name.trim().toLowerCase())
  );
  const nowIso = new Date().toISOString();
  const additions: import('../shared/types.js').ShoppingItem[] = [];

  for (let idx = 0; idx < targetList.length; idx++) {
    const m = targetList[idx];
    const lower = m.name.trim().toLowerCase();
    if (!lower || existingOpen.has(lower)) continue;
    existingOpen.add(lower);
    additions.push({
      id: `shop-rec-${Date.now()}-${idx}`,
      name: m.name.trim(),
      quantity: m.quantity,
      category: 'Other',
      checked: false,
      addedAt: nowIso,
      syncedWithBring: false,
      bringItemKey: `${lower}${m.quantity ? `::${m.quantity.trim().toLowerCase()}` : ''}`,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    });
  }

  if (additions.length > 0) {
    state.hub = await saveHubData({
      ...state.hub,
      shoppingList: [...(state.hub.shoppingList ?? []), ...additions],
    });
    // Learn unknown products into Product Catalog
    const learned = learnProductsIntoCatalog(
      state.productCatalog,
      additions.map((a) => ({
        name: a.name,
        quantity: a.quantity,
        category: a.category,
        createdByProfileId: a.createdByProfileId,
        createdByName: a.createdByName,
      }))
    );
    if (learned.addedCount > 0) {
      state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
    // If Bring! is connected, trigger immediate background push/reconcile
    if (isBringConfiguredForAutoSync()) {
      void runBringAutoReconcile();
    }
  }

  res.json({
    ok: true,
    addedCount: additions.length,
    shoppingList: state.hub.shoppingList,
  });
});

app.post('/api/bring/sync', async (req, res) => {
  if (!requireShoppingEditor(req, res)) return;
  const { items } = (req.body ?? {}) as {
    items?: Array<{ name: string; quantity?: string }>;
  };
  const result = await withBringSession(async () => {
    const sent = await sendItemsToBring(state.settings.bring, Array.isArray(items) ? items : []);
    // Persist refreshed tokens regardless of the outcome (rotated refresh tokens must not be lost)
    await persistBringAuthIfChanged(sent.auth);
    return sent;
  });
  if (!result.ok) reportBringSyncOutcome('send', false, result.error);
  res.json({
    ok: result.ok,
    sentCount: result.sentCount,
    listUuid: result.listUuid,
    error: result.error,
  });
});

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
