/** Composition root: loads the state, wires services and routers in their mount order, starts the server. */
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { saveSettings } from './configStore.js';
import { getDataDir } from './dataDir.js';
import { isHttpsEnabled } from './httpsCert.js';
import { getRunningCommit } from './systemUpdate.js';
import { createAdminSessionStore } from './adminSessions.js';
import { createProfileSessionStore } from './profileSessions.js';
import { createPinGuard } from './pinGuard.js';
import { createStepUpStore } from './stepUp.js';
import type { SessionAuth } from './profileStore.js';
import type { AppContext } from './context.js';
import { loadAppState } from './lib/appState.js';
import { getAdminAutoLogoutMinutes, hasAdminPassword, hasAdminPin, hashAdminPassword, isLegacyAdminPasswordHash, verifyAdminPassword, verifyAdminPin } from './lib/adminPassword.js';
import { createAutomationRunner } from './lib/automationRunner.js';
import { createCalendarEventService } from './lib/calendarEvents.js';
import { createBringSync } from './lib/bringSync.js';
import { createDeviceTracking } from './lib/deviceTracking.js';
import { createEntityActions } from './lib/entityActions.js';
import { createHomeworkSync } from './lib/homeworkSync.js';
import { startHttpServer } from './lib/httpServer.js';
import { createHueLiveMonitor } from './lib/hueLiveMonitor.js';
import { isSeedScene } from './lib/seedSmartHome.js';
import { activateHueScene } from './integrations.js';
import { createLiveRefresh } from './lib/liveRefresh.js';
import { createProfilePin } from './lib/profilePin.js';
import { createRewardsAward } from './lib/rewardsAward.js';
import { sanitizeSettingsForClient } from './lib/settingsSanitize.js';
import { createSseHub } from './lib/sse.js';
import { createProfileSessionRenewal } from './middleware/profileSessionRenewal.js';
import { createDisplayDeviceStore } from './lib/displayDevice.js';
import { createSessionGuards } from './middleware/sessionGuards.js';
import { createAgentRouter } from './routes/agentRouter.js';
import { createAuthRouter } from './routes/authRouter.js';
import { createCalendarRouter } from './routes/calendarRouter.js';
import { createCamerasRouter } from './routes/camerasRouter.js';
import { createDevicesRouter } from './routes/devicesRouter.js';
import { createHubRouter } from './routes/hubRouter.js';
import { createKioskMediaRouter } from './routes/kioskMediaRouter.js';
import { createLanProxyRouter } from './routes/lanProxyRouter.js';
import { createMediaRouter } from './routes/mediaRouter.js';
import { createModuleResetRouter } from './routes/moduleResetRouter.js';
import { createWallDisplayRouter } from './routes/wallDisplayRouter.js';
import { createProfilesRouter } from './routes/profilesRouter.js';
import { createRecipesRouter } from './routes/recipesRouter.js';
import { createRewardsRouter } from './routes/rewardsRouter.js';
import { createSettingsWeatherRouter } from './routes/settingsWeatherRouter.js';
import { createShoppingRouter } from './routes/shoppingRouter.js';
import { createShoppingSuggestionsRouter } from './routes/shoppingSuggestionsRouter.js';
import { createSmartHomeRouter } from './routes/smartHomeRouter.js';
import { createSystemRouter } from './routes/systemRouter.js';
import { createTodosRouter } from './routes/todosRouter.js';
import { createTransitRouter } from './routes/transitRouter.js';

const PORT = Number(process.env.PORT) || 3100;
const HTTPS_ENABLED = isHttpsEnabled();
const app = express();
// Profile photos and kiosk wallpapers bring their own larger parser; the global 1 MB limit would reject them first
const PROFILE_MEDIA_UPLOAD = /^\/api\/profiles\/[^/]+\/(avatar|background)\/?$/i;
const KIOSK_MEDIA_UPLOAD = /^\/api\/kiosk\/media\/?$/i;
const defaultJsonParser = express.json({ limit: '1mb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && (PROFILE_MEDIA_UPLOAD.test(req.path) || KIOSK_MEDIA_UPLOAD.test(req.path))) next();
  else defaultJsonParser(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

const state = await loadAppState();
const adminSessions = createAdminSessionStore(() => getAdminAutoLogoutMinutes(state.settings));
function isValidAdminToken(token: string): boolean {
  return adminSessions.isValid(token);
}

const profileSessions = createProfileSessionStore(getDataDir());
const pinGuard = createPinGuard();
const stepUp = createStepUpStore();
const displayDevices = createDisplayDeviceStore();
const sessionAuth: SessionAuth = {
  isValidAdminToken,
  isValidDisplayToken: (token) => displayDevices.isValid(token),
  getProfileIdForToken: (token) => profileSessions.resolve(token),
};
const ctx: AppContext = {
  displayDevices,
  state,
  httpsEnabled: HTTPS_ENABLED,
  adminSessions,
  profileSessions,
  pinGuard,
  stepUp,
  sessionAuth,
};

// Services in dependency order: each one only needs the ones above it
const { sseClients, broadcastSnapshot, broadcastHubChanged, broadcastKioskMediaChanged } = createSseHub(ctx);
const { refreshHueLightsLive, resyncHue, scheduleHueLiveRefresh, stopHueLiveMonitor, syncHueLiveMonitor } =
  createHueLiveMonitor(ctx, { sseClients, broadcastSnapshot });
const { performEntityActionOnSnapshot, dimHueScene, setBatteryReplaced } = createEntityActions(ctx, {
  broadcastSnapshot,
  scheduleHueLiveRefresh,
});
const { runAutomationPass } = createAutomationRunner(ctx, { broadcastSnapshot, performEntityActionOnSnapshot });
const { mergeAndTrackDevices } = createDeviceTracking(ctx);
const { syncHomeworkTasks } = createHomeworkSync(ctx, { broadcastHubChanged });
const { rescheduleAutoScan, persistRefreshedCalendarTokens, performFullRefresh } = createLiveRefresh(ctx, {
  broadcastSnapshot,
  runAutomationPass,
  mergeAndTrackDevices,
  syncHomeworkTasks,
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
  requireStepUp,
  canUseLanProxy,
  getLanProxyAccess,
  extractCameraAuthCtx,
} = createSessionGuards(ctx);

app.use(createProfileSessionRenewal(ctx));

// Creating calendar events: one check chain for the calendar route and the agent's confirm step
const calendarEvents = createCalendarEventService(ctx, { broadcastSnapshot, syncHomeworkTasks, persistRefreshedCalendarTokens });
// KI agent (off by default; ONEHOME_AGENT_ENABLED=0 forces it off)
const agent = createAgentRouter(ctx, {
  performEntityActionOnSnapshot,
  scheduleHueLiveRefresh,
  activateHueScene: async (sceneId, groupId) =>
    isSeedScene(sceneId) ? { ok: true } : activateHueScene(sceneId, groupId, state.settings),
  dimHueScene,
  afterShoppingAdded: () => {
    broadcastHubChanged();
    if (isBringConfiguredForAutoSync()) void runBringAutoReconcile();
  },
  createCalendarEvent: calendarEvents.createEvent,
  requireAdminProfile,
});

// Resolve once at startup, before a later `git pull` can move HEAD under the running process
void getRunningCommit();

let shutdownServer: ((exitCode?: number) => void) | null = null;

// ── API routes (server/routes/) ─────────────────────────────────────────────
app.use(
  createSystemRouter(ctx, {
    sseClients,
    broadcastSnapshot,
    refreshHueLightsLive,
    performFullRefresh,
    requireAdminProfile,
    requireStepUp,
    requestRestart: () => {
      if (shutdownServer) shutdownServer(0);
      else process.exit(0);
    },
  })
);
app.use(createKioskMediaRouter({ requireAdminProfile, broadcastKioskMediaChanged }));
app.use(createModuleResetRouter(ctx, { requireAdminProfile, requireStepUp, broadcastHubChanged }));
app.use(createWallDisplayRouter(ctx, { requireAdminProfile, requireStepUp }));
app.use(createCalendarRouter(ctx, {
    broadcastSnapshot,
    runAutomationPass,
    persistRefreshedCalendarTokens,
    syncHomeworkTasks,
    createCalendarEvent: calendarEvents.createEvent,
  }));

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
    dimHueScene,
    setBatteryReplaced,
    scheduleHueLiveRefresh,
    refreshHueLightsLive,
    resyncHue,
    syncHueLiveMonitor,
    performFullRefresh,
    runAutomationPass,
  })
);

app.use(createDevicesRouter(ctx, { broadcastSnapshot, mergeAndTrackDevices, requireAdminProfile }));
app.use(
  createSettingsWeatherRouter(ctx, {
    sanitizeSettingsForClient,
    requireAdminProfile,
    broadcastSnapshot,
    rescheduleAutoScan,
    syncHueLiveMonitor,
    performFullRefresh,
    onSettingsSaved: agent.onSettingsSaved,
  })
);

// ── Household & profile routes ──────────────────────────────────────────────
app.use(createHubRouter(ctx, { broadcastHubChanged, syncHomeworkTasks, requireStepUp }));
app.use(createRewardsRouter(ctx));
app.use(createTodosRouter(ctx, { broadcastHubChanged, awardCompletedTask }));
app.use(createProfilesRouter(ctx, { requireAdminProfile, requireStepUp, endSessionsAfterPinChange, checkProfilePin }));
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
    hasAdminPin: () => hasAdminPin(state.settings),
    verifyAdminPin: (pin) => verifyAdminPin(state.settings, pin),
    stepUp,
    isLegacyAdminPasswordHash,
    getAdminAutoLogoutMinutes: () => getAdminAutoLogoutMinutes(state.settings),
    adminSessions,
    profileSessions,
    pinGuard,
    checkProfilePin,
    requireAdminProfile,
  })
);

app.use(createMediaRouter(ctx, { port: PORT, requireAdminProfile }));

// Public Transit routes mounted via server/routes/transitRouter.ts
app.use(
  createTransitRouter({
    getSettings: () => state.settings,
    getProfiles: () => state.hub.familyProfiles ?? [],
    sessionAuth,
    requireAdminProfile,
  })
);

app.use(agent.router);

app.use(createCamerasRouter(ctx, { requireAdminProfile, extractCameraAuthCtx }));

// ── Static frontend, then the LAN proxy ─────────────────────────────────────
// Its Referer and Cookie fallbacks must come AFTER all /api/* routes and the built frontend files.
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
}

const lanProxy = createLanProxyRouter(ctx, { canUseLanProxy, getLanProxyAccess });
app.use(lanProxy.router);

if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.get('*', (req, res) => {
    // A missing file (icon, asset, map) must be a 404, not index.html with 200
    if (path.extname(req.path)) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const serverHandle = startHttpServer(app, ctx, {
  port: PORT,
  rescheduleAutoScan,
  syncHueLiveMonitor,
  stopHueLiveMonitor,
  performFullRefresh,
  startBringAutoSyncTimers,
  handleUpgrade: lanProxy.handleUpgrade,
});
shutdownServer = serverHandle.shutdown;
