import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import express, { type Response } from 'express';
import type {
  AutomationLogEntry,
  DeviceCategory,
  FamilyProfile,
  FamilyProfilePayload,
  HubData,
  IntegrationSettings,
  NetworkDevice,
  NetworkSnapshot,
  ScanProgress,
  SmartHomeActionRequest,
  SmartHomeEntity,
  SpotifySettings,
  TelemetryPoint,
  WebService,
} from '../shared/types.js';
import { getEffectiveTodoListIds } from '../shared/profilePermissions.js';
import {
  DEFAULT_FAMILY_TASK_TEMPLATES,
  appendLedger,
  drawRewardFromChest,
  evaluateMemberStreak,
  getOrCreateAccount,
  getTaskAssignedUserIds,
  getTaskAssignmentMode,
  isIndividualMultiTask,
  loadRewardsStore,
  resetRecurringTasksForToday,
  saveRewardsStore,
  seedDefaultFamilyTasksIfNeeded,
  todayDateIso,
} from './rewardsStore.js';
import { loadSettings, saveSettings } from './configStore.js';
import {
  deriveInitials,
  hashProfilePin,
  loadHubData,
  normalizeProfile,
  sanitizeHubForClient,
  sanitizeProfileForClient,
  saveHubData,
  verifyProfilePin,
} from './hubStore.js';
import { clearLogs, getLogs, logEvent } from './logger.js';
import { fetchWeatherForecast, searchWeatherLocations } from './weather.js';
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
  buildYouTubeAuthUrl,
  exchangeYouTubeCode,
  fetchYouTubeLibrary,
} from './youtube.js';
import {
  evaluateTransitPost,
  fetchStopDepartures,
  loadTransitCache,
  searchBvgStops,
  searchTransitCatalog,
  syncTransitSocialFeeds,
} from './transitSocial.js';
import {
  fetchBringListItems,
  importChefkochRecipe,
  listBringLists,
  reconcileBringWithShoppingList,
  searchChefkochRecipes,
  sendItemsToBring,
} from './recipesBring.js';
import { isIpInCidr, parseCidr, runLanDiscovery } from './discovery.js';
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
import {
  activateHueScene,
  executeSmartHomeAction,
  fetchHomeAssistantEntities,
  fetchHueEntities,
  fetchHueLightsStateOnly,
  isHomeAssistantConfigured,
  probeConfiguredServices,
  startHueEventStream,
} from './integrations.js';
import {
  buildGoogleOAuthUrl,
  createGoogleCalendarEvent,
  exchangeGoogleAuthCode,
  listGoogleAccountCalendars,
} from './googleCalendar.js';
import { syncAllCalendars } from './calendars.js';
import { buildWebUntisIcs, loadCachedWebUntisData } from './webuntis.js';
import { appendHistoryPoint, loadHistory } from './historyStore.js';
import { sendWakeOnLan } from './wol.js';
import { evaluateAutomations } from './automations.js';
import { attemptHuePairing, discoverHueBridges } from './hueDiscovery.js';
import { applyCleanupPurge, buildCleanupAudit } from './cleanup.js';
import { isHttpsEnabled, loadOrCreateHttpsCert } from './httpsCert.js';
import {
  canManageTargetProfile,
  clampUserPreferences,
  resolveEffectiveProfileModules,
} from '../shared/profilePermissions.js';
import { mergeDuplicateIngredients } from '../shared/ingredientMatching.js';
import {
  cleanRecipeRecord,
  loadRecipesStore,
  saveRecipesStore,
} from './recipesStore.js';
import {
  KITCHEN_BASICS_PRESET,
  bookPurchasesIntoPantry,
  cleanCatalogEntry,
  cleanPantryItem,
  deductRecipeIngredientsFromPantry,
  evaluateRecipeAgainstPantry,
  importKitchenBasicsIntoPantry,
  learnProductsIntoCatalog,
  loadInventoryStore,
  loadProductCatalogStore,
  parseRecipeIngredientLine,
  saveInventoryStore,
  saveProductCatalogStore,
} from './inventoryStore.js';
import {
  extractRequestSession,
  filterHubForProfile,
  filterMediaPresetsForProfile,
  filterSnapshotForProfile,
  loadProfilesStore,
  saveProfilesStore,
  setSessionCookies,
} from './profileStore.js';
import {
  attemptBoschPairing,
  discoverBoschControllers,
  fetchBoschEntities,
  testBoschConnection,
} from './boschSmartHome.js';

const PORT = Number(process.env.PORT) || 3100;
const HTTPS_ENABLED = isHttpsEnabled();
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

let currentSettings: IntegrationSettings = await loadSettings();
let currentHubData: HubData = await loadHubData();
let currentInventory = await loadInventoryStore();
let currentProductCatalog = await loadProductCatalogStore();
let currentRecipes = await loadRecipesStore(currentHubData.savedRecipes);
let currentRewards = await loadRewardsStore();
if (currentRecipes.length > 0 && (currentHubData.savedRecipes ?? []).length === 0) {
  currentHubData = { ...currentHubData, savedRecipes: currentRecipes };
}
// Seed everyday family tasks once (without removing existing user tasks) & reset recurring tasks for today
{
  const seeded = seedDefaultFamilyTasksIfNeeded(currentHubData.todoLists);
  const reset = resetRecurringTasksForToday(seeded.lists);
  if (seeded.changed || reset.changed) {
    currentHubData = await saveHubData({ ...currentHubData, todoLists: reset.lists });
  }
}
// Single Source of Truth: load/migrate profiles from data/profiles.json
currentHubData = {
  ...currentHubData,
  familyProfiles: await loadProfilesStore(currentHubData.familyProfiles),
};

// One-time privacy migration: assign any legacy untagged Spotify favorites to the primary Spotify-linked/admin profile
{
  const profiles = currentHubData.familyProfiles ?? [];
  const legacyOwner =
    profiles.find((p) => p.personalSettings?.spotifyConnected || p.personalSettings?.spotifyAccessToken) ??
    profiles.find((p) => p.role === 'admin');
  if (legacyOwner && currentHubData.mediaPresets.some((p) => p.kind === 'spotify' && !p.profileId)) {
    const migratedPresets = currentHubData.mediaPresets.map((p) =>
      p.kind === 'spotify' && !p.profileId ? { ...p, profileId: legacyOwner.id } : p
    );
    currentHubData = await saveHubData({
      ...currentHubData,
      mediaPresets: migratedPresets,
    });
  }
}

// One-time migration: promote any per-profile Spotify App Client ID/Secret (e.g. from "Papa") into central system settings
{
  const missingCentralCreds =
    !currentSettings.spotify.clientId?.trim() || !currentSettings.spotify.clientSecret?.trim();
  if (missingCentralCreds) {
    const donor = (currentHubData.familyProfiles ?? []).find(
      (p) =>
        p.personalSettings?.spotifyClientId?.trim() &&
        p.personalSettings?.spotifyClientSecret?.trim()
    );
    if (donor?.personalSettings?.spotifyClientId && donor?.personalSettings?.spotifyClientSecret) {
      currentSettings = await saveSettings({
        ...currentSettings,
        spotify: {
          ...currentSettings.spotify,
          enabled: true,
          clientId: donor.personalSettings.spotifyClientId.trim(),
          clientSecret: donor.personalSettings.spotifyClientSecret.trim(),
        },
      });
      logEvent(
        'info',
        'spotify',
        `Migrated Spotify Client ID/Secret from profile "${donor.displayName}" to central system settings`
      );
    }
  }
}
let liveHistory: TelemetryPoint[] = await loadHistory();
let automationLogs: AutomationLogEntry[] = [];
const sseClients = new Set<Response>();

let scanProgress: ScanProgress = {
  running: false,
  phase: 'Idle',
  percent: 0,
  warnings: [],
};

const initialUntisCache = await loadCachedWebUntisData(currentSettings.calendars);
let snapshot: NetworkSnapshot = buildEmptySnapshot();

function buildEmptySnapshot(): NetworkSnapshot {
  return {
    mode: 'live',
    scan: scanProgress,
    devices: [],
    smartHome: [],
    services: [],
    calendarEvents: initialUntisCache.events,
    calendarSources: currentSettings.calendars,
    webUntisData: initialUntisCache.extras,
    automations: currentSettings.automations,
    automationLogs: [],
    history: [],
    stats: {
      totalDevices: 0,
      onlineDevices: 0,
      untrustedDevices: 0,
      smartHomeCount: 0,
      activeLights: 0,
      powerDrawW: 0,
      solarGenW: 0,
      dashboardsCount: 0,
      webServicesCount: 0,
      upcomingEventsCount: 0,
      avgLatencyMs: 0,
    },
  };
}

function broadcastSnapshot(): void {
  if (sseClients.size === 0) return;
  const payload = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function computeStats(data: Omit<NetworkSnapshot, 'stats'>): NetworkSnapshot['stats'] {
  const onlineDevices = data.devices.filter((d) => d.status === 'online').length;
  const untrustedDevices = data.devices.filter((d) => d.mac && !d.trusted).length;
  const activeLights = data.smartHome.filter((e) => e.domain === 'light' && e.state === 'on').length;
  const powerDrawW = Math.round(
    data.smartHome
      .filter((e) => e.unit === 'W' && e.domain !== 'energy' && typeof e.numericValue === 'number')
      .reduce((acc, e) => acc + (e.numericValue ?? 0), 0)
  );
  const solarGenW = Math.round(
    data.smartHome
      .filter((e) => e.domain === 'energy' && e.unit === 'W' && typeof e.numericValue === 'number')
      .reduce((acc, e) => acc + (e.numericValue ?? 0), 0)
  );
  const dashboardsCount = data.services.filter((s) =>
    ['dashboard', 'monitoring', 'router', 'storage'].includes(s.kind)
  ).length;
  const latencies = data.devices.map((d) => d.latencyMs).filter((v): v is number => typeof v === 'number');
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((acc, v) => acc + v, 0) / latencies.length)
    : 0;
  const now = Date.now();
  const upcomingEventsCount = data.calendarEvents.filter((e) => new Date(e.end).getTime() >= now).length;

  return {
    totalDevices: data.devices.length,
    onlineDevices,
    untrustedDevices,
    smartHomeCount: data.smartHome.length,
    activeLights,
    powerDrawW,
    solarGenW,
    dashboardsCount,
    webServicesCount: data.services.length,
    upcomingEventsCount,
    avgLatencyMs,
  };
}

function getDeviceOverrideKey(d: Pick<NetworkDevice, 'mac' | 'ip'>): string {
  return d.mac ? d.mac.toUpperCase() : d.ip;
}

function applyTrustedFlags(devices: NetworkDevice[]): NetworkDevice[] {
  const trustedSet = new Set(currentSettings.trustedMacs.map((m) => m.toUpperCase()));
  const overrides = currentSettings.deviceOverrides ?? {};
  return devices.map((d) => {
    const ov = overrides[getDeviceOverrideKey(d)] ?? overrides[d.ip];
    return {
      ...d,
      category: ov?.category ?? d.category,
      hostname: ov?.customName?.trim() ? ov.customName.trim() : d.hostname,
      trusted: d.isLocalHost || d.isGateway || (d.mac ? trustedSet.has(d.mac.toUpperCase()) : true),
    };
  });
}

export function deduplicateServicesByIp(
  services: WebService[],
  customUrls: Set<string> = new Set()
): WebService[] {
  const byIp = new Map<string, WebService[]>();
  for (const s of services) {
    const key = (s.ip || s.url).trim();
    const list = byIp.get(key) ?? [];
    list.push(s);
    byIp.set(key, list);
  }

  const result: WebService[] = [];
  for (const group of byIp.values()) {
    const hasPort80 = group.some((s) => s.port === 80);
    const port443 = group.find((s) => s.port === 443 && s.protocol === 'https') ?? group.find((s) => s.port === 443);

    if (hasPort80 && port443) {
      // Both 80 and 443 exist on this IP: keep only 443 HTTPS (plus any explicitly user-pinned non-80 custom URL)
      result.push(port443);
      for (const s of group) {
        if (s.url !== port443.url && s.port !== 80 && customUrls.has(s.url)) {
          result.push(s);
        }
      }
      continue;
    }

    // Even without port 80, drop plain-HTTP duplicates when HTTPS counterpart exists on same IP (e.g. 8080 vs 443/8443, 5000 vs 5001)
    const httpsPorts = new Set(group.filter((s) => s.protocol === 'https').map((s) => s.port));
    const filtered = group.filter((s) => {
      if (customUrls.has(s.url)) return true;
      if (s.port === 80 && httpsPorts.has(443)) return false;
      if (s.port === 5000 && httpsPorts.has(5001)) return false;
      if (s.port === 9000 && httpsPorts.has(9443)) return false;
      if (s.port === 8080 && (httpsPorts.has(443) || httpsPorts.has(8443))) return false;
      return true;
    });
    result.push(...filtered);
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

function mergeServices(lanServices: WebService[], configured: WebService[]): WebService[] {
  const byUrl = new Map<string, WebService>();
  for (const s of lanServices) byUrl.set(s.url, s);
  for (const s of configured) {
    if (!byUrl.has(s.url)) byUrl.set(s.url, s);
  }
  const customUrls = new Set(currentSettings.customServices.map((c) => c.url));
  return deduplicateServicesByIp(Array.from(byUrl.values()), customUrls);
}

async function performEntityActionOnSnapshot(
  entityId: string,
  req: SmartHomeActionRequest
): Promise<{ ok: boolean; newState?: string; error?: string }> {
  const entity = snapshot.smartHome.find((e) => e.id === entityId || e.entityId === entityId);
  if (!entity) return { ok: false, error: 'Entity not found' };

  const res = await executeSmartHomeAction(entity, req, currentSettings);
  if (!res.ok) return res;

  snapshot = {
    ...snapshot,
    smartHome: snapshot.smartHome.map((e) => {
      if (e.id !== entity.id) return e;
      const updatedAttrs = { ...e.attributes };
      if (req.action === 'set_color' && req.hexColor) updatedAttrs.hexColor = req.hexColor;
      if (req.action === 'set_color_temp' && typeof req.colorTempK === 'number') {
        updatedAttrs.colorTempK = req.colorTempK;
        updatedAttrs.colorTemp = `${req.colorTempK}K`;
      }
      if (req.action === 'set_mode' && req.mode) {
        updatedAttrs.operationMode = req.mode;
      }
      if (req.action === 'set_calibration' && typeof req.offset === 'number') {
        updatedAttrs.temperatureOffset = req.offset;
      }
      if (req.action === 'set_schedule' && req.schedule) {
        updatedAttrs.activeSchedule = req.schedule;
        updatedAttrs.boostMode = req.schedule === 'BOOST';
        if (req.schedule !== 'BOOST') updatedAttrs.operationMode = 'AUTOMATIC';
      }
      return {
        ...e,
        state: res.newState ?? e.state,
        numericValue: res.newNumericValue ?? e.numericValue,
        attributes: updatedAttrs,
        lastUpdated: new Date().toISOString(),
      };
    }),
  };
  snapshot.stats = computeStats(snapshot);
  broadcastSnapshot();
  if (entity.source === 'hue') {
    scheduleHueLiveRefresh(250);
  }
  return { ok: true, newState: res.newState };
}

// ── Live Philips Hue Real-Time Sync (CLIP v2 SSE + Lightweight Fallback Poll) ─
let stopHueEventStreamFn: (() => void) | null = null;
let huePollTimer: ReturnType<typeof setInterval> | null = null;
let hueDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let hueRefreshInFlight = false;
let hueRefreshQueued = false;
let huePollTick = 0;

async function refreshHueLightsLive(): Promise<boolean> {
  if (!currentSettings.hue.enabled || !currentSettings.hue.bridgeIp?.trim() || !currentSettings.hue.apiKey?.trim()) {
    return false;
  }
  if (hueRefreshInFlight) {
    hueRefreshQueued = true;
    return false;
  }
  hueRefreshInFlight = true;
  try {
    const liveMap = await fetchHueLightsStateOnly(currentSettings);
    if (!liveMap) return false;

    const existingHueLightIds = new Set(
      snapshot.smartHome
        .filter((e) => e.source === 'hue' && e.domain === 'light' && e.entityId)
        .map((e) => e.entityId as string)
    );
    const hasMissingLight = Array.from(liveMap.keys()).some((id) => !existingHueLightIds.has(id));

    if (hasMissingLight) {
      const fullHue = await fetchHueEntities(currentSettings);
      if (fullHue.entities.length > 0) {
        const nonHueLights = snapshot.smartHome.filter((e) => !(e.source === 'hue' && e.domain !== 'hub'));
        const nextBase = {
          ...snapshot,
          smartHome: [...nonHueLights, ...fullHue.entities],
          hueScenes: fullHue.scenes.length > 0 ? fullHue.scenes : snapshot.hueScenes,
        };
        snapshot = { ...nextBase, stats: computeStats(nextBase) };
        broadcastSnapshot();
        return true;
      }
    }

    const nowIso = new Date().toISOString();
    let changed = false;
    const updatedSmartHome = snapshot.smartHome.map((e) => {
      if (e.source !== 'hue' || e.domain !== 'light' || !e.entityId) return e;
      const live = liveMap.get(e.entityId);
      if (!live) return e;

      const nextState = live.on ? 'on' : 'off';
      const nextBrightness = live.brightness ?? e.numericValue;
      const prevReachable = e.attributes.reachable !== false;
      const prevHex = typeof e.attributes.hexColor === 'string' ? e.attributes.hexColor : undefined;
      const prevCtK = typeof e.attributes.colorTempK === 'number' ? e.attributes.colorTempK : undefined;

      const entityChanged =
        nextState !== e.state ||
        nextBrightness !== e.numericValue ||
        live.reachable !== prevReachable ||
        (live.hexColor !== undefined && live.hexColor !== prevHex) ||
        (live.colorTempK !== undefined && live.colorTempK !== prevCtK);

      if (!entityChanged) return e;
      changed = true;
      return {
        ...e,
        state: nextState,
        numericValue: nextBrightness,
        attributes: {
          ...e.attributes,
          reachable: live.reachable,
          ...(live.hexColor ? { hexColor: live.hexColor } : {}),
          ...(live.colorTempK ? { colorTempK: live.colorTempK, colorTemp: `${live.colorTempK}K` } : {}),
        },
        lastUpdated: nowIso,
      };
    });

    if (changed) {
      const nextBase = { ...snapshot, smartHome: updatedSmartHome };
      snapshot = { ...nextBase, stats: computeStats(nextBase) };
      broadcastSnapshot();
    }
    return changed;
  } finally {
    hueRefreshInFlight = false;
    if (hueRefreshQueued) {
      hueRefreshQueued = false;
      scheduleHueLiveRefresh(150);
    }
  }
}

function scheduleHueLiveRefresh(delayMs = 150): void {
  if (hueDebounceTimer) {
    clearTimeout(hueDebounceTimer);
  }
  hueDebounceTimer = setTimeout(() => {
    hueDebounceTimer = null;
    void refreshHueLightsLive();
  }, delayMs);
}

function stopHueLiveMonitor(): void {
  if (stopHueEventStreamFn) {
    stopHueEventStreamFn();
    stopHueEventStreamFn = null;
  }
  if (huePollTimer) {
    clearInterval(huePollTimer);
    huePollTimer = null;
  }
  if (hueDebounceTimer) {
    clearTimeout(hueDebounceTimer);
    hueDebounceTimer = null;
  }
}

function syncHueLiveMonitor(): void {
  stopHueLiveMonitor();
  const bridgeIp = currentSettings.hue.bridgeIp?.trim() ?? '';
  const apiKey = currentSettings.hue.apiKey?.trim() ?? '';
  if (!currentSettings.hue.enabled || !bridgeIp || !apiKey) return;

  // 1. Sub-second real-time push via Hue Bridge CLIP v2 EventStream
  stopHueEventStreamFn = startHueEventStream(bridgeIp, apiKey, () => {
    scheduleHueLiveRefresh(120);
  });

  // 2. Lightweight fallback poller (3s when UI clients are open, 15s when idle)
  huePollTick = 0;
  huePollTimer = setInterval(() => {
    huePollTick += 1;
    if (sseClients.size === 0 && huePollTick % 5 !== 0) return;
    void refreshHueLightsLive();
  }, 3000);

  logEvent('info', 'hue', `Live Hue state monitor active for bridge ${bridgeIp} (CLIP v2 SSE + 3s poll)`);
}

async function runAutomationPass(forceRuleId?: string): Promise<void> {
  const { updatedRules, newLogs } = await evaluateAutomations({
    rules: currentSettings.automations,
    devices: snapshot.devices,
    smartHome: snapshot.smartHome,
    calendarEvents: snapshot.calendarEvents,
    cooldownMin: currentSettings.automationCooldownMin,
    performEntityAction: performEntityActionOnSnapshot,
    forceRuleId,
  });

  currentSettings = { ...currentSettings, automations: updatedRules };
  if (newLogs.length) {
    automationLogs = [...newLogs, ...automationLogs].slice(0, 40);
  }
  snapshot = {
    ...snapshot,
    automations: updatedRules,
    automationLogs,
  };
  broadcastSnapshot();
}

let autoScanTimer: ReturnType<typeof setInterval> | null = null;

function rescheduleAutoScan(): void {
  if (autoScanTimer) {
    clearInterval(autoScanTimer);
    autoScanTimer = null;
  }
  const sec = currentSettings.autoScanIntervalSec;
  if (sec > 0) {
    autoScanTimer = setInterval(() => {
      void performFullRefresh();
    }, sec * 1000);
  }
}

let scanGeneration = 0;

async function persistRefreshedCalendarTokens(
  updatedSources: IntegrationSettings['calendars']
): Promise<void> {
  const byId = new Map(updatedSources.map((s) => [s.id, s]));
  let changed = false;
  const nextCalendars = currentSettings.calendars.map((orig) => {
    const upd = byId.get(orig.id);
    if (!upd || orig.type !== 'google_oauth') return orig;
    if (
      (upd.accessToken && upd.accessToken !== orig.accessToken) ||
      (upd.tokenExpiry && upd.tokenExpiry !== orig.tokenExpiry)
    ) {
      changed = true;
      return {
        ...orig,
        accessToken: upd.accessToken ?? orig.accessToken,
        tokenExpiry: upd.tokenExpiry ?? orig.tokenExpiry,
      };
    }
    return orig;
  });
  if (changed) {
    currentSettings = await saveSettings({
      ...currentSettings,
      calendars: nextCalendars,
    });
  }
}

async function performFullRefresh(force = false): Promise<void> {
  if (scanProgress.running && !force) return;
  const myGen = ++scanGeneration;

  scanProgress = {
    running: true,
    phase: 'Starting LAN discovery',
    percent: 5,
    startedAt: new Date().toISOString(),
    warnings: [],
  };
  snapshot = { ...snapshot, mode: 'live', scan: scanProgress };
  broadcastSnapshot();

  try {
    const [lan, ha, hue, bosch, cfgServices, cal] = await Promise.all([
      runLanDiscovery(currentSettings, (partial) => {
        if (myGen !== scanGeneration) return;
        scanProgress = { ...scanProgress, ...partial };
        snapshot = { ...snapshot, scan: scanProgress };
        broadcastSnapshot();
      }),
      fetchHomeAssistantEntities(currentSettings),
      fetchHueEntities(currentSettings),
      fetchBoschEntities(currentSettings),
      probeConfiguredServices(currentSettings),
      syncAllCalendars(currentSettings.calendars),
    ]);

    if (myGen !== scanGeneration) return;

    const warnings = [...lan.warnings];
    if (ha.warning) {
      warnings.push(ha.warning);
      logEvent('warn', 'home_assistant', ha.warning);
    }
    if (hue.warning) {
      warnings.push(hue.warning);
      logEvent('warn', 'hue', hue.warning);
    }
    if (bosch.warning) {
      warnings.push(bosch.warning);
      logEvent('warn', 'bosch', bosch.warning);
    }
    logEvent('info', 'discovery', `Scan complete: ${lan.devices.length} devices, ${ha.entities.length + hue.entities.length + bosch.entities.length + lan.smartHomeFromLan.length} entities, ${cal.events.length} calendar events`);

    const haConfigured = isHomeAssistantConfigured(currentSettings);
    const smartHomeFromLan = haConfigured
      ? lan.smartHomeFromLan
      : lan.smartHomeFromLan.filter((e) => e.source !== 'home_assistant');
    const smartHome: SmartHomeEntity[] = [
      ...(haConfigured ? ha.entities : []),
      ...hue.entities,
      ...bosch.entities,
      ...smartHomeFromLan,
    ];

    // Ensure every configured / active Smart Home controller (Hue Bridge, Bosch SHC, Home Assistant) is listed under Bridges / Hubs
    const nowIso = new Date().toISOString();
    const hasHubFor = (source: SmartHomeEntity['source'], ipOrHost?: string) =>
      smartHome.some(
        (e) =>
          e.domain === 'hub' &&
          e.source === source &&
          (!ipOrHost || !e.deviceIp || e.deviceIp === ipOrHost)
      );

    if (currentSettings.hue.enabled || currentSettings.hue.bridgeIp || hue.entities.length > 0) {
      const hueIp = currentSettings.hue.bridgeIp?.trim() || undefined;
      const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'hue');
      if (existing) {
        existing.attributes = {
          ...existing.attributes,
          managedDevices: hue.entities.length,
          paired: Boolean(currentSettings.hue.apiKey),
        };
      } else if (!hasHubFor('hue', hueIp)) {
        smartHome.push({
          id: `hub-configured-hue-${hueIp || 'default'}`,
          name: hueIp ? `Philips Hue Bridge (${hueIp})` : 'Philips Hue Bridge',
          source: 'hue',
          domain: 'hub',
          room: 'Bridges & Hubs',
          state: hue.warning ? 'offline' : 'online',
          attributes: {
            ip: hueIp ?? '',
            managedDevices: hue.entities.length,
            paired: Boolean(currentSettings.hue.apiKey),
          },
          deviceIp: hueIp,
          controllable: false,
          lastUpdated: nowIso,
        });
      }
    }

    if (
      currentSettings.boschSmartHome.enabled ||
      currentSettings.boschSmartHome.controllerIp ||
      bosch.entities.length > 0
    ) {
      const boschIp = currentSettings.boschSmartHome.controllerIp?.trim() || undefined;
      const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'bosch');
      if (existing) {
        existing.attributes = {
          ...existing.attributes,
          managedDevices: bosch.entities.length,
          paired: Boolean(currentSettings.boschSmartHome.clientCertPem),
        };
      } else if (!hasHubFor('bosch', boschIp)) {
        smartHome.push({
          id: `hub-configured-bosch-${boschIp || 'default'}`,
          name: boschIp ? `Bosch Smart Home Controller (${boschIp})` : 'Bosch Smart Home Controller',
          source: 'bosch',
          domain: 'hub',
          room: 'Bridges & Hubs',
          state: bosch.warning ? 'offline' : 'online',
          attributes: {
            ip: boschIp ?? '',
            managedDevices: bosch.entities.length,
            paired: Boolean(currentSettings.boschSmartHome.clientCertPem),
          },
          deviceIp: boschIp,
          controllable: false,
          lastUpdated: nowIso,
        });
      }
    }

    if (haConfigured) {
      let haHost: string | undefined;
      try {
        if (currentSettings.homeAssistant.url) {
          haHost = new URL(currentSettings.homeAssistant.url).hostname;
        }
      } catch {
        haHost = currentSettings.homeAssistant.url || undefined;
      }
      const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'home_assistant');
      if (existing) {
        existing.attributes = {
          ...existing.attributes,
          managedDevices: ha.entities.length,
          url: currentSettings.homeAssistant.url ?? '',
        };
      } else if (!hasHubFor('home_assistant', haHost)) {
        smartHome.push({
          id: `hub-configured-ha-${haHost || 'default'}`,
          name: haHost ? `Home Assistant (${haHost})` : 'Home Assistant',
          source: 'home_assistant',
          domain: 'hub',
          room: 'Bridges & Hubs',
          state: ha.warning ? 'offline' : 'online',
          attributes: {
            ip: haHost ?? '',
            url: currentSettings.homeAssistant.url ?? '',
            managedDevices: ha.entities.length,
          },
          deviceIp: haHost,
          controllable: false,
          lastUpdated: nowIso,
        });
      }
    }

    const services = mergeServices(lan.services, cfgServices);
    const devices = await mergeAndTrackDevices(applyTrustedFlags(lan.devices), lan.subnet);
    await persistRefreshedCalendarTokens(cal.updatedSources);

    scanProgress = {
      running: false,
      phase: 'Discovery complete',
      percent: 100,
      startedAt: scanProgress.startedAt,
      completedAt: new Date().toISOString(),
      subnet: lan.subnet,
      localIp: lan.localIp,
      gatewayIp: lan.gatewayIp,
      warnings,
    };

    const tempBase = {
      mode: 'live' as const,
      scan: scanProgress,
      devices,
      smartHome,
      hueScenes: hue.scenes,
      services,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
      automations: currentSettings.automations,
      automationLogs,
      history: liveHistory,
    };
    const stats = computeStats(tempBase);
    const tempEntity = smartHome.find((e) => e.unit === '°C' && typeof e.numericValue === 'number');
    const co2Entity = smartHome.find((e) => e.unit === 'ppm' && typeof e.numericValue === 'number');

    liveHistory = await appendHistoryPoint(liveHistory, {
      ts: new Date().toISOString(),
      onlineDevices: stats.onlineDevices,
      avgLatencyMs: stats.avgLatencyMs,
      powerDrawW: stats.powerDrawW,
      solarGenW: stats.solarGenW,
      indoorTempC: tempEntity?.numericValue,
      co2Ppm: co2Entity?.numericValue,
    });

    snapshot = { ...tempBase, history: liveHistory, stats };
    broadcastSnapshot();
    await runAutomationPass();
  } catch (err) {
    if (myGen !== scanGeneration) return;
    scanProgress = {
      ...scanProgress,
      running: false,
      phase: 'Scan failed',
      percent: 0,
      warnings: [err instanceof Error ? err.message : 'Discovery failed'],
    };
    snapshot = { ...snapshot, scan: scanProgress };
    broadcastSnapshot();
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: snapshot.mode, scanning: scanProgress.running });
});

function runGitCmd(args: string[], timeoutMs = 8000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: process.cwd(), timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      resolve(String(stdout ?? '').trim());
    });
  });
}

function readHostWatcherStatus(): {
  hostWatcherReady: boolean;
  updatePending: boolean;
  lastUpdateResult?: {
    ok: boolean;
    finishedAt?: string;
    commit?: string;
    exitCode?: number;
    message?: string;
  };
} {
  const dataDir = path.resolve(process.cwd(), 'data');
  const readyPath = path.join(dataDir, '.update-worker-ready');
  const triggerPath = path.join(dataDir, '.update-requested');
  const resultPath = path.join(dataDir, '.update-last-result.json');

  let hostWatcherReady = false;
  try {
    const stat = fs.statSync(readyPath);
    // Heartbeat written every ~5s; consider active if updated within last 90s
    hostWatcherReady = Date.now() - stat.mtimeMs < 90_000;
  } catch {
    hostWatcherReady = false;
  }

  const updatePending = fs.existsSync(triggerPath);

  let lastUpdateResult:
    | { ok: boolean; finishedAt?: string; commit?: string; exitCode?: number; message?: string }
    | undefined;
  try {
    const raw = fs.readFileSync(resultPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      ok?: boolean;
      finishedAt?: string;
      commit?: string;
      exitCode?: number;
      message?: string;
    };
    if (typeof parsed.ok === 'boolean') {
      lastUpdateResult = {
        ok: parsed.ok,
        finishedAt: parsed.finishedAt,
        commit: parsed.commit,
        exitCode: parsed.exitCode,
        message: parsed.message,
      };
    }
  } catch {
    // ignore missing/invalid result file
  }

  return { hostWatcherReady, updatePending, lastUpdateResult };
}

app.get('/api/system/update-status', async (req, res) => {
  const session = extractRequestSession(
    req,
    currentHubData.familyProfiles ?? [],
    !isAdminSessionExpired()
  );
  const canUpdate = isStrictAdminSession(session);
  const checkedAt = new Date().toISOString();
  const isInsideDocker = fs.existsSync('/.dockerenv');
  const scriptExists = fs.existsSync(path.resolve(process.cwd(), 'scripts', 'update-rpi.sh'));
  const executionMode: 'script' | 'host_trigger' =
    !isInsideDocker && scriptExists ? 'script' : 'host_trigger';
  const watcher = readHostWatcherStatus();

  const envBuildCommit =
    process.env.BUILD_COMMIT && process.env.BUILD_COMMIT !== 'unknown'
      ? process.env.BUILD_COMMIT.trim().slice(0, 7)
      : undefined;
  let currentCommit =
    (await runGitCmd(['rev-parse', '--short', 'HEAD'], 4000)) ?? envBuildCommit;
  let currentFull = (await runGitCmd(['rev-parse', 'HEAD'], 4000)) ?? undefined;
  let branch = (await runGitCmd(['rev-parse', '--abbrev-ref', 'HEAD'], 4000)) ?? 'main';
  let remoteCommit: string | undefined;
  let behindCount = 0;
  let latestMessage: string | undefined;
  let error: string | undefined;

  const fetched = !isInsideDocker ? await runGitCmd(['fetch', 'origin', 'main', '--quiet'], 8000) : null;
  if (fetched !== null) {
    remoteCommit = (await runGitCmd(['rev-parse', '--short', 'origin/main'], 4000)) ?? undefined;
    const countRaw = await runGitCmd(['rev-list', '--count', 'HEAD..origin/main'], 4000);
    behindCount = countRaw ? Math.max(0, Number(countRaw) || 0) : 0;
    latestMessage = (await runGitCmd(['log', '-1', '--pretty=%s', 'origin/main'], 4000)) ?? undefined;
  } else {
    // GitHub public commits API (works cleanly inside Docker without .git directory)
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const ghRes = await fetch('https://api.github.com/repos/thielnorman-git/OneHome/commits/main', {
        headers: { 'User-Agent': 'OneHome/2.0', Accept: 'application/vnd.github+json' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (ghRes.ok) {
        const ghJson = (await ghRes.json()) as { sha?: string; commit?: { message?: string } };
        if (ghJson.sha) {
          remoteCommit = ghJson.sha.slice(0, 7);
          latestMessage = ghJson.commit?.message?.split('\n')[0];
          if (currentFull && !ghJson.sha.startsWith(currentFull) && currentCommit !== remoteCommit) {
            behindCount = 1;
          } else if (currentCommit && remoteCommit && currentCommit !== remoteCommit) {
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
    currentHubData.familyProfiles ?? [],
    !isAdminSessionExpired()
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
      const triggerPath = path.resolve(process.cwd(), 'data', '.update-requested');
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
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
  sseClients.add(res);
  void refreshHueLightsLive();

  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
      sseClients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

app.get('/api/snapshot', (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  res.json(filterSnapshotForProfile(snapshot, session.profile, session.isAdmin));
});

app.post('/api/scan', (_req, res) => {
  void performFullRefresh();
  res.json({ started: true, scan: scanProgress });
});

app.post('/api/calendars/events', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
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

  const targetSource = currentSettings.calendars.find(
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

  const cal = await syncAllCalendars(currentSettings.calendars);
  await persistRefreshedCalendarTokens(cal.updatedSources);
  const nextBase = {
    ...snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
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
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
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

  currentSettings = await saveSettings({
    ...currentSettings,
    calendars: [...(currentSettings.calendars ?? []), newSource],
  });

  if (Array.isArray(body.assignProfileIds) && body.assignProfileIds.length > 0) {
    const assignSet = new Set(body.assignProfileIds);
    const updatedProfiles = profiles.map((p) =>
      assignSet.has(p.id)
        ? { ...p, assignedCalendarIds: Array.from(new Set([...(p.assignedCalendarIds ?? []), id])) }
        : p
    );
    const persisted = await saveProfilesStore(updatedProfiles);
    currentHubData = await saveHubData({ ...currentHubData, familyProfiles: persisted });
  }

  const cal = await syncAllCalendars(currentSettings.calendars);
  const nextBase = {
    ...snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  res.status(201).json({
    ok: true,
    source: newSource,
    sources: currentSettings.calendars,
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.put('/api/calendars/sources/:id', async (req, res) => {
  const { id } = req.params;
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const allowed =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
  if (!allowed) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }

  const existingSources = currentSettings.calendars ?? [];
  const target = existingSources.find((s) => s.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Calendar source not found.' });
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
  const nextGcalId =
    body.googleCalendarId !== undefined ? String(body.googleCalendarId).trim() : target.googleCalendarId;
  let nextUrl = body.url !== undefined ? String(body.url).trim() : target.url;
  if (!nextUrl && nextGcalId) {
    nextUrl = `https://calendar.google.com/calendar/ical/${encodeURIComponent(nextGcalId)}/public/basic.ics`;
  }

  const updatedSource: import('../shared/types.js').CalendarSource = {
    ...target,
    name: body.name !== undefined ? String(body.name).trim() || target.name : target.name,
    color:
      typeof body.color === 'string' && body.color.startsWith('#') ? body.color : target.color,
    enabled: body.enabled !== undefined ? Boolean(body.enabled) : target.enabled,
    visible: body.visible !== undefined ? Boolean(body.visible) : target.visible,
    hidden: body.visible !== undefined ? !body.visible : target.hidden,
    googleCalendarId: nextGcalId || undefined,
    url: nextUrl || undefined,
  };

  currentSettings = await saveSettings({
    ...currentSettings,
    calendars: existingSources.map((s) => (s.id === id ? updatedSource : s)),
  });

  if (Array.isArray(body.assignProfileIds)) {
    const assignSet = new Set(body.assignProfileIds);
    const updatedProfiles = profiles.map((p) => {
      const current = new Set(p.assignedCalendarIds ?? []);
      if (assignSet.has(p.id)) current.add(id);
      else current.delete(id);
      return { ...p, assignedCalendarIds: Array.from(current) };
    });
    const persisted = await saveProfilesStore(updatedProfiles);
    currentHubData = await saveHubData({ ...currentHubData, familyProfiles: persisted });
  }

  const cal = await syncAllCalendars(currentSettings.calendars);
  const nextBase = {
    ...snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  res.json({
    ok: true,
    source: updatedSource,
    sources: currentSettings.calendars,
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/calendars/sources/:id', async (req, res) => {
  const { id } = req.params;
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const allowed =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
  if (!allowed) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }

  const existingSources = currentSettings.calendars ?? [];
  currentSettings = await saveSettings({
    ...currentSettings,
    calendars: existingSources.filter((s) => s.id !== id),
  });

  const updatedProfiles = profiles.map((p) => ({
    ...p,
    assignedCalendarIds: (p.assignedCalendarIds ?? []).filter((cid) => cid !== id),
  }));
  const persisted = await saveProfilesStore(updatedProfiles);
  currentHubData = await saveHubData({ ...currentHubData, familyProfiles: persisted });

  const cal = await syncAllCalendars(currentSettings.calendars);
  const nextBase = {
    ...snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  res.json({
    ok: true,
    sources: currentSettings.calendars,
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.post('/api/calendars/sync', async (_req, res) => {
  const cal = await syncAllCalendars(currentSettings.calendars);
  await persistRefreshedCalendarTokens(cal.updatedSources);
  const nextBase = {
    ...snapshot,
    calendarEvents: cal.events,
    calendarSources: cal.updatedSources,
    webUntisData: cal.webUntisData,
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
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
  const untisSources = currentSettings.calendars.filter((s) => s.type === 'webuntis' && s.enabled);

  if (sourceId === 'all') {
    const enabledIds = new Set(untisSources.map((s) => s.id));
    const events = snapshot.calendarEvents.filter(
      (e) => e.sourceType === 'webuntis' && enabledIds.has(e.sourceId)
    );
    const allExtras = (snapshot.webUntisData ?? []).filter((x) => enabledIds.has(x.sourceId));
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
  const events = snapshot.calendarEvents.filter((e) => e.sourceId === src.id);
  const extras = (snapshot.webUntisData ?? []).find((x) => x.sourceId === src.id);
  const safeName = src.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'webuntis';
  const ics = buildWebUntisIcs(src.name, events, extras);
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}.ics"`);
  res.send(ics);
});

app.post('/api/smarthome/:id/toggle', async (req, res) => {
  const result = await performEntityActionOnSnapshot(req.params.id, { action: 'toggle' });
  if (!result.ok) {
    res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
    return;
  }
  res.json({ ok: true, newState: result.newState, snapshot });
});

app.post('/api/smarthome/:id/action', async (req, res) => {
  const body = req.body as SmartHomeActionRequest;
  const result = await performEntityActionOnSnapshot(req.params.id, body);
  if (!result.ok) {
    res.status(result.error === 'Entity not found' ? 404 : 400).json(result);
    return;
  }
  res.json({ ok: true, newState: result.newState, snapshot });
});

app.post('/api/smarthome/room/:room/lights', async (req, res) => {
  const room = decodeURIComponent(req.params.room);
  const { state, brightness } = req.body as { state?: 'on' | 'off'; brightness?: number };
  const targets = snapshot.smartHome.filter(
    (e) => e.controllable && e.domain === 'light' && (room === 'ALL' || e.room === room)
  );
  for (const t of targets) {
    if (typeof brightness === 'number') {
      const clamped = Math.max(0, Math.min(100, Math.round(brightness)));
      await performEntityActionOnSnapshot(
        t.id,
        clamped === 0 ? { action: 'turn_off' } : { action: 'set_brightness', value: clamped }
      );
    } else {
      const action = state === 'on' ? 'turn_on' : 'turn_off';
      await performEntityActionOnSnapshot(t.id, { action });
    }
  }
  if (targets.some((t) => t.source === 'hue')) {
    scheduleHueLiveRefresh(250);
  }
  res.json({ ok: true, count: targets.length, snapshot });
});

app.post('/api/devices/:id/wol', async (req, res) => {
  const device = snapshot.devices.find((d) => d.id === req.params.id);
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
  const device = snapshot.devices.find((d) => d.id === req.params.id);
  if (!device || !device.mac) {
    res.status(404).json({ ok: false, error: 'Device or MAC not found' });
    return;
  }
  const macUpper = device.mac.toUpperCase();
  const exists = currentSettings.trustedMacs.some((m) => m.toUpperCase() === macUpper);
  const trustedMacs = exists
    ? currentSettings.trustedMacs.filter((m) => m.toUpperCase() !== macUpper)
    : [...currentSettings.trustedMacs, macUpper];

  currentSettings = await saveSettings({ ...currentSettings, trustedMacs });
  const updatedDevices = applyTrustedFlags(snapshot.devices);
  const nextBase = { ...snapshot, devices: updatedDevices };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();
  res.json({ ok: true, trusted: !exists, snapshot });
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
  const device = snapshot.devices.find((d) => d.id === req.params.id);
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
  const nextOverrides = { ...(currentSettings.deviceOverrides ?? {}) };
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

  currentSettings = await saveSettings({ ...currentSettings, deviceOverrides: nextOverrides });
  const updatedDevices = applyTrustedFlags(snapshot.devices);
  const nextBase = { ...snapshot, devices: updatedDevices };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();
  logEvent('info', 'devices', `Updated device "${device.hostname || device.ip}" (${category ?? 'unchanged'})`);
  res.json({
    ok: true,
    device: updatedDevices.find((d) => d.id === device.id),
    snapshot,
  });
});

app.post('/api/automations/:id/run', async (req, res) => {
  await runAutomationPass(req.params.id);
  res.json({ ok: true, snapshot });
});

app.get('/api/hue/discover', async (_req, res) => {
  const bridges = await discoverHueBridges(snapshot.devices, currentSettings.hue.bridgeIp);
  res.json({ bridges });
});

app.post('/api/hue/pair', async (req, res) => {
  const { bridgeIp } = req.body as {
    bridgeIp?: string;
  };
  const targetIp = (bridgeIp || currentSettings.hue.bridgeIp || '').trim();
  if (!targetIp) {
    res.status(400).json({ status: 'error', message: 'No Hue Bridge IP provided or discovered.' });
    return;
  }

  const result = await attemptHuePairing(targetIp);
  if (result.status === 'paired' && result.apiKey) {
    currentSettings = await saveSettings({
      ...currentSettings,
      hue: {
        enabled: true,
        bridgeIp: targetIp,
        apiKey: result.apiKey,
      },
    });
    syncHueLiveMonitor();
    void performFullRefresh(true);
    res.json({
      status: 'paired',
      bridgeIp: targetIp,
      apiKey: result.apiKey,
      message: result.message,
      settings: currentSettings,
    });
    return;
  }

  res.json(result);
});

app.post('/api/hue/scenes/:id/activate', async (req, res) => {
  const { groupId } = (req.body ?? {}) as { groupId?: string };
  const result = await activateHueScene(req.params.id, groupId, currentSettings);
  if (!result.ok) {
    res.status(400).json(result);
    return;
  }
  scheduleHueLiveRefresh(250);
  res.json({ ok: true, snapshot });
});

app.post('/api/hue/refresh', async (_req, res) => {
  const updated = await refreshHueLightsLive();
  res.json({ ok: true, updated, snapshot });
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
  const state = `np_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  pendingGoogleOAuth.set(state, {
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
    state,
  });
  res.json({ ok: true, authUrl, state });
});

app.get('/api/google/oauth/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  const renderPopupResult = (payload: Record<string, unknown>) => {
    const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const json = JSON.stringify({ type: 'np-google-oauth', nonce, ...payload });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Google Calendar Connected' : 'Authorization Failed'}</h3>
      <p>${payload.ok ? 'You can close this window and return to OneHome.' : String(payload.error || 'Error')}</p>
      <script>
        (function() {
          var msg = ${json};
          try {
            localStorage.setItem('np_google_oauth_result', JSON.stringify(msg));
          } catch (e) {}
          try {
            if (window.opener) {
              window.opener.postMessage(msg, '*');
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

  const pending = pendingGoogleOAuth.get(state);
  pendingGoogleOAuth.delete(state);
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
    clientSecret: pending.clientSecret,
  });
});

app.post('/api/google/calendars/list', async (req, res) => {
  const { accessToken } = (req.body ?? {}) as { accessToken?: string };
  const result = await listGoogleAccountCalendars(accessToken ?? '');
  res.json(result);
});

app.get('/api/bosch/discover', async (req, res) => {
  const queryIp = typeof req.query.ip === 'string' ? req.query.ip.trim() : '';
  const controllers = await discoverBoschControllers(
    snapshot.devices,
    queryIp || currentSettings.boschSmartHome.controllerIp
  );
  res.json({ controllers });
});

app.post('/api/bosch/pair', async (req, res) => {
  const body = req.body as {
    controllerIp?: string;
    systemPassword?: string;
    clientId?: string;
    clientName?: string;
    clientCertPem?: string;
    clientKeyPem?: string;
    forceNewCert?: boolean;
  };

  const result = await attemptBoschPairing({
    controllerIp: body.controllerIp ?? currentSettings.boschSmartHome.controllerIp,
    systemPassword: body.systemPassword ?? currentSettings.boschSmartHome.systemPassword,
    clientId: body.clientId ?? currentSettings.boschSmartHome.clientId,
    clientName: body.clientName ?? currentSettings.boschSmartHome.clientName,
    clientCertPem: body.clientCertPem ?? currentSettings.boschSmartHome.clientCertPem,
    clientKeyPem: body.clientKeyPem ?? currentSettings.boschSmartHome.clientKeyPem,
    forceNewCert: body.forceNewCert,
  });

  if (result.status === 'paired' && result.clientCertPem && result.clientKeyPem) {
    currentSettings = await saveSettings({
      ...currentSettings,
      boschSmartHome: {
        ...currentSettings.boschSmartHome,
        enabled: true,
        controllerIp: (body.controllerIp ?? currentSettings.boschSmartHome.controllerIp).trim(),
        systemPassword: body.systemPassword ?? currentSettings.boschSmartHome.systemPassword,
        clientId: body.clientId ?? currentSettings.boschSmartHome.clientId,
        clientName: body.clientName ?? currentSettings.boschSmartHome.clientName,
        clientCertPem: result.clientCertPem,
        clientKeyPem: result.clientKeyPem,
        paired: true,
      },
    });
    void performFullRefresh(true);
    res.json({ ...result, settings: currentSettings });
    return;
  }

  res.json(result);
});

app.get('/api/settings', (_req, res) => {
  res.json(currentSettings);
});

app.get('/api/weather', async (req, res) => {
  const force = req.query.force === '1';
  const forecast = await fetchWeatherForecast(currentSettings.weather, force);
  res.json({ ok: true, weather: forecast });
});

app.get('/api/weather/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const results = await searchWeatherLocations(q);
  res.json({ results });
});

app.get('/api/hub', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  const reset = resetRecurringTasksForToday(currentHubData.todoLists);
  if (reset.changed) {
    currentHubData = await saveHubData({ ...currentHubData, todoLists: reset.lists });
  }
  res.json(sanitizeHubForClient(filterHubForProfile(currentHubData, session.profile, session.isAdmin)));
});

app.put('/api/hub', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  if (!session.isAdmin && !session.profile) {
    res.status(403).json({ ok: false, error: 'Forbidden: guest mode is read-only.' });
    return;
  }
  const body = req.body as Partial<HubData>;
  // Auto-learn any new products added to OneHome's shoppingList into `data/productCatalog.json`
  if (Array.isArray(body.shoppingList) && body.shoppingList.length > 0) {
    const learned = learnProductsIntoCatalog(
      currentProductCatalog,
      body.shoppingList.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        category: item.category,
        createdByProfileId: item.createdByProfileId,
        createdByName: item.createdByName,
      }))
    );
    if (learned.addedCount > 0) {
      currentProductCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
  }
  let nextProfiles = currentHubData.familyProfiles ?? [];
  if (Array.isArray(body.familyProfiles)) {
    const existingById = new Map((currentHubData.familyProfiles ?? []).map((p) => [p.id, p]));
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
    nextProfiles = candidate;
  }

  let nextTodoLists = currentHubData.todoLists;
  if (Array.isArray(body.todoLists)) {
    const validated = validateTodoListsWrite(currentHubData.todoLists, body.todoLists, session);
    if (!validated.ok) {
      res.status(403).json({ ok: false, error: validated.error });
      return;
    }
    nextTodoLists = validated.todoLists;
  }

  let nextMediaPresets = currentHubData.mediaPresets;
  if (Array.isArray(body.mediaPresets)) {
    const activeProfileId = session.profile?.id;
    // Preserve all presets owned by OTHER profiles (and any Spotify presets not belonging to active profile)
    const untouchedOtherPresets = currentHubData.mediaPresets.filter((p) => {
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

  currentHubData = await saveHubData({
    mealPlan: Array.isArray(body.mealPlan) ? body.mealPlan : currentHubData.mealPlan,
    mealCalendar:
      body.mealCalendar && typeof body.mealCalendar === 'object'
        ? body.mealCalendar
        : currentHubData.mealCalendar ?? {},
    savedRecipes: Array.isArray(body.savedRecipes) ? body.savedRecipes : currentHubData.savedRecipes ?? [],
    shoppingList: Array.isArray(body.shoppingList) ? body.shoppingList : currentHubData.shoppingList,
    mediaPresets: nextMediaPresets,
    todoLists: nextTodoLists,
    familyProfiles: nextProfiles,
  });
  res.json({
    ok: true,
    hub: sanitizeHubForClient(filterHubForProfile(currentHubData, session.profile, session.isAdmin)),
  });
});

// ── To-Do Workflow, Four-Eyes Approval, Points, 5-Day Streaks & Treasure Chests ──
function isStrictAdminSession(session: { isAdmin: boolean; profile: FamilyProfile | null }): boolean {
  return Boolean(session.isAdmin || session.profile?.role === 'admin');
}

function isRewardsManager(session: { isAdmin: boolean; profile: FamilyProfile | null }): boolean {
  return Boolean(
    session.isAdmin ||
      session.profile?.role === 'admin' ||
      session.profile?.role === 'parent'
  );
}

function sameStringList(a: string[], b: string[]): boolean {
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

function normalizeTodoItemAssignments(
  item: HubData['todoLists'][number]['items'][number]
): HubData['todoLists'][number]['items'][number] {
  const ids = getTaskAssignedUserIds(item);
  const mode = ids.length > 1 ? getTaskAssignmentMode(item) : 'first_wins';
  return {
    ...item,
    assignedUserIds: ids.length > 0 ? ids : undefined,
    assignedToProfileId: ids.length === 1 ? ids[0] : undefined,
    assignmentMode: ids.length > 1 ? mode : undefined,
  };
}

function syncAggregateIndividualStatus(item: HubData['todoLists'][number]['items'][number]): void {
  const ids = getTaskAssignedUserIds(item);
  const map = item.completionsByUser ?? {};
  const allDone = ids.length > 0 && ids.every((uid) => map[uid]?.status === 'done');
  const anyPending = ids.some((uid) => map[uid]?.status === 'pending_approval');
  item.done = allDone;
  item.status = allDone ? 'done' : anyPending ? 'pending_approval' : 'open';
}

function isProtectedTodoItem(
  item: HubData['todoLists'][number]['items'][number],
  profileId: string | undefined
): boolean {
  if (!profileId) return true;
  if ((item.points ?? 0) > 0) return true;
  if (item.requiresApproval) return true;
  if (item.linkedChestId || item.unlocksBonusChestId) return true;
  if (item.recurrence && item.recurrence !== 'once') return true;
  const ids = getTaskAssignedUserIds(item);
  if (ids.length > 1 || (ids.length === 1 && ids[0] !== profileId)) return true;
  if (item.assignmentMode && item.assignmentMode !== 'first_wins') return true;
  if (!item.createdByProfileId || item.createdByProfileId !== profileId) return true;
  return false;
}

function sameTodoDays(a?: number[], b?: number[]): boolean {
  const arrA = Array.isArray(a) ? [...a].sort((x, y) => x - y) : [];
  const arrB = Array.isArray(b) ? [...b].sort((x, y) => x - y) : [];
  return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
}

function isTodoItemUnchanged(
  prev: HubData['todoLists'][number]['items'][number],
  next: HubData['todoLists'][number]['items'][number]
): boolean {
  return (
    prev.title === next.title &&
    (prev.points ?? 0) === (next.points ?? 0) &&
    (prev.category ?? 'household') === (next.category ?? 'household') &&
    (prev.recurrence ?? 'once') === (next.recurrence ?? 'once') &&
    sameTodoDays(prev.recurrenceDays, next.recurrenceDays) &&
    sameStringList(getTaskAssignedUserIds(prev), getTaskAssignedUserIds(next)) &&
    getTaskAssignmentMode(prev) === getTaskAssignmentMode(next) &&
    JSON.stringify(prev.completionsByUser ?? {}) === JSON.stringify(next.completionsByUser ?? {}) &&
    Boolean(prev.requiresApproval) === Boolean(next.requiresApproval) &&
    (prev.linkedChestId ?? '') === (next.linkedChestId ?? '') &&
    (prev.unlocksBonusChestId ?? '') === (next.unlocksBonusChestId ?? '') &&
    (prev.priority ?? 'normal') === (next.priority ?? 'normal') &&
    (prev.dueDate ?? '') === (next.dueDate ?? '') &&
    Boolean(prev.done) === Boolean(next.done) &&
    (prev.status ?? (prev.done ? 'done' : 'open')) === (next.status ?? (next.done ? 'done' : 'open'))
  );
}

function validateTodoListsWrite(
  existingLists: HubData['todoLists'],
  incomingLists: HubData['todoLists'],
  session: { isAdmin: boolean; profile: FamilyProfile | null }
): { ok: true; todoLists: HubData['todoLists'] } | { ok: false; error: string } {
  if (isStrictAdminSession(session)) {
    const normalized = incomingLists.map((list) => ({
      ...list,
      items: (list.items ?? []).map((it) => normalizeTodoItemAssignments(it)),
    }));
    return { ok: true, todoLists: normalized };
  }

  const profile = session.profile;
  if (!profile) {
    return { ok: false, error: 'Forbidden: guest mode is read-only.' };
  }

  const allowedListIds = new Set(getEffectiveTodoListIds(profile));
  const existingById = new Map(existingLists.map((l) => [l.id, l]));
  const incomingById = new Map(incomingLists.map((l) => [l.id, l]));

  // Non-admins may not create new lists
  for (const inc of incomingLists) {
    if (!existingById.has(inc.id)) {
      return { ok: false, error: 'Forbidden: Nur Administratoren dürfen neue Aufgabenlisten erstellen.' };
    }
  }

  const mergedLists: HubData['todoLists'] = [];

  for (const existingList of existingLists) {
    const incomingList = incomingById.get(existingList.id);
    if (!incomingList) {
      // If list wasn't visible to this profile, keep it intact; otherwise block list deletion
      const isHiddenForProfile = allowedListIds.size > 0 && !allowedListIds.has(existingList.id);
      if (isHiddenForProfile) {
        mergedLists.push(existingList);
        continue;
      }
      return { ok: false, error: 'Forbidden: Nur Administratoren dürfen Aufgabenlisten löschen.' };
    }

    if (incomingList.name !== existingList.name) {
      return { ok: false, error: 'Forbidden: Nur Administratoren dürfen Aufgabenlisten umbenennen.' };
    }

    const existingItems = new Map(existingList.items.map((it) => [it.id, it]));
    const incomingItems = new Map(incomingList.items.map((it) => [it.id, it]));

    // Check deletions
    for (const prev of existingList.items) {
      if (!incomingItems.has(prev.id)) {
        if (isProtectedTodoItem(prev, profile.id) || !profile.permissions.canEditTodos) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen zugewiesene oder geschützte Aufgaben löschen.',
          };
        }
      }
    }

    // Check edits and additions
    const validatedItems: HubData['todoLists'][number]['items'] = [];
    for (const next of incomingList.items) {
      const prev = existingItems.get(next.id);
      if (prev) {
        if (isTodoItemUnchanged(prev, next)) {
          validatedItems.push(prev);
          continue;
        }
        if (isProtectedTodoItem(prev, profile.id)) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen Aufgaben oder Münz-/Punktewerte bearbeiten.',
          };
        }
        if (!profile.permissions.canEditTodos) {
          return { ok: false, error: 'Forbidden: Keine Berechtigung zum Bearbeiten von Aufgaben.' };
        }
        if (Number(next.points ?? 0) !== 0) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen Münz-/Punktewerte festlegen oder ändern.',
          };
        }
        const nextAssigned = getTaskAssignedUserIds(next);
        if (
          (next.recurrence ?? 'once') !== 'once' ||
          Boolean(next.requiresApproval) ||
          Boolean(next.linkedChestId) ||
          Boolean(next.unlocksBonusChestId) ||
          nextAssigned.length > 1 ||
          (nextAssigned.length === 1 && nextAssigned[0] !== profile.id) ||
          (next.assignmentMode && next.assignmentMode !== 'first_wins') ||
          (next.completionsByUser && Object.keys(next.completionsByUser).length > 0)
        ) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen Zuweisung, Wiederholung oder Belohnungsregeln ändern.',
          };
        }
        validatedItems.push({
          ...prev,
          title: String(next.title ?? '').trim() || prev.title,
          category: next.category ?? prev.category,
          priority: next.priority ?? prev.priority,
          dueDate: next.dueDate || undefined,
          points: 0,
          recurrence: 'once',
          recurrenceDays: undefined,
          requiresApproval: false,
          linkedChestId: undefined,
          unlocksBonusChestId: undefined,
          assignedToProfileId: profile.id,
          assignedUserIds: [profile.id],
          assignmentMode: undefined,
        });
      } else {
        // Newly added task by non-admin: only allowed as personal 0-point note task
        if (!profile.permissions.canEditTodos) {
          return { ok: false, error: 'Forbidden: Keine Berechtigung zum Erstellen von Aufgaben.' };
        }
        if (Number(next.points ?? 0) !== 0) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen Münz-/Punktewerte festlegen.',
          };
        }
        const nextAssigned = getTaskAssignedUserIds(next);
        if (
          (next.recurrence ?? 'once') !== 'once' ||
          Boolean(next.requiresApproval) ||
          Boolean(next.linkedChestId) ||
          Boolean(next.unlocksBonusChestId) ||
          nextAssigned.length > 1 ||
          (nextAssigned.length === 1 && nextAssigned[0] !== profile.id) ||
          (next.assignmentMode && next.assignmentMode !== 'first_wins') ||
          (next.completionsByUser && Object.keys(next.completionsByUser).length > 0)
        ) {
          return {
            ok: false,
            error: 'Forbidden: Nur Administratoren dürfen zugewiesene, wiederkehrende oder Belohnungs-Aufgaben erstellen.',
          };
        }
        const title = String(next.title ?? '').trim();
        if (!title) continue;
        validatedItems.push({
          id: next.id || `task-${Date.now()}`,
          title,
          done: false,
          status: 'open',
          priority: next.priority ?? 'normal',
          category: next.category ?? 'personal',
          points: 0,
          recurrence: 'once',
          requiresApproval: false,
          assignedToProfileId: profile.id,
          assignedUserIds: [profile.id],
          createdAt: next.createdAt || new Date().toISOString(),
          createdByProfileId: profile.id,
          createdByName: profile.displayName || profile.name,
        });
      }
    }

    mergedLists.push({
      ...existingList,
      items: validatedItems,
    });
  }

  return { ok: true, todoLists: mergedLists };
}

async function awardCompletedTask(params: {
  item: HubData['todoLists'][number]['items'][number];
  memberProfileId: string;
  actorProfile?: FamilyProfile | null;
}): Promise<{
  pointsAwarded: number;
  streakUpdated: boolean;
  bonusChestsGranted: Array<{ id: string; chestName: string; reason: string }>;
}> {
  const { item, memberProfileId, actorProfile } = params;
  const account = getOrCreateAccount(currentRewards, memberProfileId);
  const pts = Math.max(0, Math.round(Number(item.points ?? 0)));
  const bonusChestsGranted: Array<{ id: string; chestName: string; reason: string }> = [];

  if (pts > 0) {
    account.points += pts;
    appendLedger(
      currentRewards,
      {
        profileId: memberProfileId,
        delta: pts,
        reason: `Aufgabe erledigt: ${item.title}`,
        source: 'task',
        taskId: item.id,
        actorProfileId: actorProfile?.id,
        actorName: actorProfile?.displayName || actorProfile?.name,
      },
      account.points
    );
  }

  // Optional direct bonus chest unlocked by a special task
  if (item.unlocksBonusChestId) {
    const chestCfg = currentRewards.chests.find((c) => c.id === item.unlocksBonusChestId && c.active);
    if (chestCfg) {
      const bonus = {
        id: `bchest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        profileId: memberProfileId,
        chestId: chestCfg.id,
        chestName: chestCfg.name,
        reason: `Sonderaufgabe: ${item.title}`,
        grantedAt: new Date().toISOString(),
        opened: false,
      };
      currentRewards.bonusChests = [bonus, ...(currentRewards.bonusChests ?? [])];
      bonusChestsGranted.push({ id: bonus.id, chestName: bonus.chestName, reason: bonus.reason });
      appendLedger(
        currentRewards,
        {
          profileId: memberProfileId,
          delta: 0,
          reason: `Sonderaufgabe schaltet Truhe „${chestCfg.name}“ frei: ${item.title}`,
          source: 'task',
          taskId: item.id,
          chestId: chestCfg.id,
          actorProfileId: actorProfile?.id,
          actorName: actorProfile?.displayName || actorProfile?.name,
        },
        account.points
      );
    }
  }

  const streakRes = evaluateMemberStreak({
    store: currentRewards,
    profileId: memberProfileId,
    todoLists: currentHubData.todoLists,
  });
  if (streakRes.bonusChestGranted) {
    bonusChestsGranted.push({
      id: streakRes.bonusChestGranted.id,
      chestName: streakRes.bonusChestGranted.chestName,
      reason: streakRes.bonusChestGranted.reason,
    });
  }

  currentRewards = await saveRewardsStore(currentRewards);
  return {
    pointsAwarded: pts,
    streakUpdated: streakRes.streakUpdated,
    bonusChestsGranted,
  };
}

app.get('/api/rewards', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!session.isAdmin && !session.profile) {
    res.status(403).json({ ok: false, error: 'Forbidden: guest mode cannot access rewards.' });
    return;
  }
  res.json({
    ok: true,
    rewards: currentRewards,
    templates: DEFAULT_FAMILY_TASK_TEMPLATES,
  });
});

app.put('/api/rewards/config', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Belohnungen & Schatztruhen konfigurieren.' });
    return;
  }
  const body = (req.body ?? {}) as {
    chests?: typeof currentRewards.chests;
    rewards?: typeof currentRewards.rewards;
    streakRule?: typeof currentRewards.streakRule;
  };
  currentRewards = await saveRewardsStore({
    ...currentRewards,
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
  res.json({ ok: true, rewards: currentRewards });
});

app.post('/api/rewards/points/adjust', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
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
  const account = getOrCreateAccount(currentRewards, profileId);
  account.points = Math.max(0, account.points + delta);
  appendLedger(
    currentRewards,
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
  currentRewards = await saveRewardsStore(currentRewards);
  res.json({ ok: true, rewards: currentRewards, account });
});

app.post('/api/rewards/streak/adjust', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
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
  const account = getOrCreateAccount(currentRewards, profileId);
  if (body.reset) {
    account.currentStreak = 0;
    account.lastCompletedDate = undefined;
    account.lastStreakBonusCycleKey = undefined;
  } else if (typeof body.currentStreak === 'number' && Number.isFinite(body.currentStreak)) {
    account.currentStreak = Math.max(0, Math.round(body.currentStreak));
    account.longestStreak = Math.max(account.longestStreak, account.currentStreak);
  }
  currentRewards = await saveRewardsStore(currentRewards);
  res.json({ ok: true, rewards: currentRewards, account });
});

app.post('/api/rewards/chests/open', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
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

  const account = getOrCreateAccount(currentRewards, targetProfileId);
  let chestId = String(body.chestId || '').trim();
  const bonusChest = body.bonusChestId
    ? currentRewards.bonusChests.find(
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

  const chest = currentRewards.chests.find((c) => c.id === chestId && c.active);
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

  const drawn = drawRewardFromChest({ store: currentRewards, profileId: targetProfileId, chestId: chest.id });
  if (!drawn.ok || !drawn.reward) {
    res.status(400).json({ ok: false, error: drawn.error || 'Keine Belohnung im Truhen-Pool.' });
    return;
  }

  const reward = drawn.reward;
  if (!bonusChest && chest.cost > 0) {
    account.points -= chest.cost;
    appendLedger(
      currentRewards,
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
      currentRewards,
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
  currentRewards.vouchers = [voucher, ...(currentRewards.vouchers ?? [])];

  if (bonusChest) {
    bonusChest.opened = true;
    bonusChest.openedAt = new Date().toISOString();
    bonusChest.wonVoucherId = voucher.id;
  }

  currentRewards = await saveRewardsStore(currentRewards);
  logEvent('info', 'rewards', `Opened ${chest.name} for ${targetProfileId} -> ${reward.title}`);
  res.json({ ok: true, voucher, reward, chest, rewards: currentRewards });
});

app.post('/api/rewards/direct/redeem', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Bitte wähle zuerst ein Profil aus.' });
    return;
  }
  const body = (req.body ?? {}) as { rewardId?: string; profileId?: string };
  const targetProfileId =
    (isRewardsManager(session) && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
  const reward = currentRewards.rewards.find(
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
  const account = getOrCreateAccount(currentRewards, targetProfileId);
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
  currentRewards.vouchers = [voucher, ...(currentRewards.vouchers ?? [])];
  appendLedger(
    currentRewards,
    {
      profileId: targetProfileId,
      delta: -cost,
      reason: `Direkt eingelöst: ${reward.title}`,
      source: 'direct_reward',
      rewardId: reward.id,
    },
    account.points
  );
  currentRewards = await saveRewardsStore(currentRewards);
  res.json({ ok: true, voucher, rewards: currentRewards });
});

app.post('/api/rewards/vouchers/:id/fulfill', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Gutscheine abhaken.' });
    return;
  }
  const voucher = currentRewards.vouchers.find((v) => v.id === req.params.id);
  if (!voucher) {
    res.status(404).json({ ok: false, error: 'Gutschein nicht gefunden.' });
    return;
  }
  voucher.redeemed = true;
  voucher.redeemedAt = new Date().toISOString();
  voucher.redeemedByProfileId = session.profile?.id;
  voucher.redeemedByName = session.profile?.displayName || session.profile?.name || 'Admin';
  currentRewards = await saveRewardsStore(currentRewards);
  res.json({ ok: true, voucher, rewards: currentRewards });
});

app.post('/api/todos/:listId/items/:itemId/complete', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = currentHubData.todoLists.find((l) => l.id === listId);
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

  const completerProfile = (currentHubData.familyProfiles ?? []).find((p) => p.id === completerId);
  const completerName = completerProfile?.displayName || completerProfile?.name || 'Familie';
  const nowIso = new Date().toISOString();
  const today = todayDateIso();

  // Multi-assignee 'individual' mode: per-member completion & approval state
  if (isIndividualMultiTask(item)) {
    const targetId =
      completerId && assignedIds.includes(completerId)
        ? completerId
        : assignedIds.find((uid) => item.completionsByUser?.[uid]?.status !== 'done') || assignedIds[0];
    const targetProfile = (currentHubData.familyProfiles ?? []).find((p) => p.id === targetId);
    const targetName = targetProfile?.displayName || targetProfile?.name || completerName;

    const prevEntry = item.completionsByUser?.[targetId];
    if (prevEntry?.status === 'done') {
      res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, pointsAwarded: 0 });
      return;
    }

    item.completionsByUser = { ...(item.completionsByUser ?? {}) };

    if (item.requiresApproval && !manager) {
      item.completionsByUser[targetId] = {
        status: 'pending_approval',
        completedAt: nowIso,
        completedByName: targetName,
      };
      syncAggregateIndividualStatus(item);
      currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
      res.json({
        ok: true,
        pendingApproval: true,
        todoLists: currentHubData.todoLists,
        rewards: currentRewards,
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
    syncAggregateIndividualStatus(item);
    currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });

    const award = targetId
      ? await awardCompletedTask({ item, memberProfileId: targetId, actorProfile: session.profile })
      : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

    res.json({
      ok: true,
      pendingApproval: false,
      todoLists: currentHubData.todoLists,
      rewards: currentRewards,
      ...award,
    });
    return;
  }

  // Standard single-assignee OR 'first_wins' mode: first completion finishes for all
  if (item.done || item.status === 'done') {
    res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, pointsAwarded: 0 });
    return;
  }

  // Four-eyes approval: if active and completed by a non-manager (`member`), hold for parent/admin confirmation
  if (item.requiresApproval && !manager) {
    item.done = false;
    item.status = 'pending_approval';
    item.completedByProfileId = completerId || undefined;
    item.completedByName = completerName;
    item.completedAt = nowIso;
    currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
    res.json({
      ok: true,
      pendingApproval: true,
      todoLists: currentHubData.todoLists,
      rewards: currentRewards,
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
  currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });

  const award = completerId
    ? await awardCompletedTask({ item, memberProfileId: completerId, actorProfile: session.profile })
    : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

  res.json({
    ok: true,
    pendingApproval: false,
    todoLists: currentHubData.todoLists,
    rewards: currentRewards,
    ...award,
  });
});

app.post('/api/todos/:listId/items/:itemId/approve', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Aufgaben freigeben.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = currentHubData.todoLists.find((l) => l.id === listId);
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
      res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, pointsAwarded: 0 });
      return;
    }
    const prev = item.completionsByUser?.[targetId];
    if (prev?.status === 'done') {
      res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, pointsAwarded: 0 });
      return;
    }
    const memberProfile = (currentHubData.familyProfiles ?? []).find((p) => p.id === targetId);
    item.completionsByUser = { ...(item.completionsByUser ?? {}) };
    item.completionsByUser[targetId] = {
      status: 'done',
      completedAt: prev?.completedAt || nowIso,
      completedByName: prev?.completedByName || memberProfile?.displayName || memberProfile?.name,
      approvedByProfileId: session.profile?.id,
      approvedAt: nowIso,
    };
    item.lastResetDate = todayDateIso();
    syncAggregateIndividualStatus(item);
    currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });

    const award = await awardCompletedTask({ item, memberProfileId: targetId, actorProfile: session.profile });
    res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, ...award });
    return;
  }

  if (item.done && item.status === 'done') {
    res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards, pointsAwarded: 0 });
    return;
  }
  const memberId = item.completedByProfileId || getTaskAssignedUserIds(item)[0] || '';
  item.done = true;
  item.status = 'done';
  item.approvedByProfileId = session.profile?.id;
  item.approvedAt = nowIso;
  item.lastResetDate = todayDateIso();
  currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });

  const award = memberId
    ? await awardCompletedTask({ item, memberProfileId: memberId, actorProfile: session.profile })
    : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

  res.json({
    ok: true,
    todoLists: currentHubData.todoLists,
    rewards: currentRewards,
    ...award,
  });
});

app.post('/api/todos/:listId/items/:itemId/reject', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isRewardsManager(session)) {
    res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Freigaben zurücksetzen.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = currentHubData.todoLists.find((l) => l.id === listId);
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
      syncAggregateIndividualStatus(item);
    }
    currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
    res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards });
    return;
  }
  item.done = false;
  item.status = 'open';
  item.completedAt = undefined;
  item.completedByProfileId = undefined;
  item.completedByName = undefined;
  currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
  res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards });
});

app.post('/api/todos/:listId/items/:itemId/reopen', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!session.profile && !session.isAdmin) {
    res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
    return;
  }
  const { listId, itemId } = req.params;
  const body = (req.body ?? {}) as { profileId?: string };
  const list = currentHubData.todoLists.find((l) => l.id === listId);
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
      syncAggregateIndividualStatus(item);
      currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
      res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards });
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
      syncAggregateIndividualStatus(item);
    }
    currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
    res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards });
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
  item.done = false;
  item.status = 'open';
  item.completedAt = undefined;
  item.completedByProfileId = undefined;
  item.completedByName = undefined;
  item.approvedAt = undefined;
  item.approvedByProfileId = undefined;
  currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
  res.json({ ok: true, todoLists: currentHubData.todoLists, rewards: currentRewards });
});

// Admin-only unfiltered list of ALL current To-Do lists & tasks (used by Admin Family Profile Editor)
app.get('/api/admin/todo-lists', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isStrictAdminSession(session)) {
    res.status(403).json({ ok: false, error: 'Forbidden: Nur Administratoren dürfen alle Aufgabenlisten abrufen.' });
    return;
  }
  const reset = resetRecurringTasksForToday(currentHubData.todoLists);
  if (reset.changed) {
    currentHubData = await saveHubData({ ...currentHubData, todoLists: reset.lists });
  }
  res.json({ ok: true, todoLists: currentHubData.todoLists });
});

app.post('/api/todos/seed-defaults', async (req, res) => {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  if (!isStrictAdminSession(session)) {
    res.status(403).json({ ok: false, error: 'Forbidden: Nur Administratoren dürfen Vorlagen mit Münzwerten importieren.' });
    return;
  }
  const body = (req.body ?? {}) as { listId?: string };
  const targetList =
    (body.listId ? currentHubData.todoLists.find((l) => l.id === body.listId) : undefined) ??
    currentHubData.todoLists[0];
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
  currentHubData = await saveHubData({ ...currentHubData, todoLists: currentHubData.todoLists });
  res.json({ ok: true, addedCount: added.length, todoLists: currentHubData.todoLists });
});

// ── Family Profiles CRUD & 4-Digit PIN Auth ──────────────────────────────────
app.get('/api/profiles', (_req, res) => {
  res.json({
    ok: true,
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

function applyProfileTaskAssignments(
  todoLists: HubData['todoLists'],
  profileId: string,
  desiredTaskIds: string[]
): HubData['todoLists'] {
  const desiredSet = new Set(desiredTaskIds.map((x) => String(x).trim()).filter(Boolean));
  return todoLists.map((list) => ({
    ...list,
    items: (list.items ?? []).map((item) => {
      const currentIds = getTaskAssignedUserIds(item);
      const hadProfile = currentIds.includes(profileId);
      const wantsProfile = desiredSet.has(item.id);
      if (hadProfile === wantsProfile) return item;

      const nextIds = wantsProfile
        ? [...currentIds, profileId]
        : currentIds.filter((uid) => uid !== profileId);

      const nextMode =
        nextIds.length > 1
          ? item.assignmentMode ?? 'individual'
          : undefined;

      return {
        ...item,
        assignedUserIds: nextIds.length > 0 ? nextIds : undefined,
        assignedToProfileId: nextIds.length === 1 ? nextIds[0] : undefined,
        assignmentMode: nextMode,
      };
    }),
  }));
}

app.post('/api/profiles', async (req, res) => {
  const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
  const name = String(payload.name ?? '').trim();
  const displayName = String(payload.displayName ?? '').trim() || name;
  if (!name) {
    res.status(400).json({ ok: false, error: 'Profile name is required.' });
    return;
  }
  const existing = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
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
      ? applyProfileTaskAssignments(currentHubData.todoLists, created.id, payload.assignedTaskIds)
      : currentHubData.todoLists;

  const persistedProfiles = await saveProfilesStore([...existing, created]);
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
    todoLists: nextTodoLists,
  });
  logEvent('info', 'profiles', `Created family profile "${created.displayName}" (${created.role})`);
  res.status(201).json({
    ok: true,
    profile: sanitizeProfileForClient(created),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
    todoLists: currentHubData.todoLists,
  });
});

app.put('/api/profiles/:id', async (req, res) => {
  const { id } = req.params;
  const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
  const actorIsStrictAdmin = isStrictAdminSession(session);
  const actorIsGodAdmin =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.permissions.canAccessAdmin));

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
      ? applyProfileTaskAssignments(currentHubData.todoLists, id, payload.assignedTaskIds)
      : currentHubData.todoLists;

  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
    todoLists: nextTodoLists,
  });
  logEvent('info', 'profiles', `Updated family profile "${updated.displayName}" (${updated.role})`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
    todoLists: currentHubData.todoLists,
  });
});

// Self-service personal settings update (Spotify, YouTube, start transit stop, meal wishes, to-do lists, userPreferences)
// Strictly enforces Admin precedence: cannot modify permissions, adminOverrides, or disable Admin-enforced modules/lists.
app.patch('/api/profiles/:id/personal', async (req, res) => {
  const { id } = req.params;
  const body = (req.body ?? {}) as {
    personalSettings?: FamilyProfile['personalSettings'];
    mealWishes?: string[];
    assignedTodoListIds?: string[];
    userPreferences?: FamilyProfile['userPreferences'];
    pin?: string;
  };
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());

  // Optional self-service PIN change — ONLY allowed if Admin delegated `canChangeOwnPin` or Admin session
  let nextPinHash = target.pinHash;
  if (body.pin !== undefined) {
    if (!session.isAdmin && !target.permissions.canChangeOwnPin) {
      res.status(403).json({ ok: false, error: 'PIN change is not delegated for this profile.' });
      return;
    }
    const trimmedPin = String(body.pin).trim();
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
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
  });
  logEvent('info', 'profiles', `Updated personal settings for "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id', async (req, res) => {
  const { id } = req.params;
  const existing = currentHubData.familyProfiles ?? [];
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
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedRemaining,
  });
  await removeProfileBackgroundFiles(id);
  await removeProfileAvatarFiles(id);
  if (currentSettings.dashboardPrefs?.activeProfileId === id) {
    currentSettings = await saveSettings({
      ...currentSettings,
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        activeProfileId: undefined,
      },
    });
  }
  logEvent('info', 'profiles', `Deleted family profile "${target.displayName}"`);
  res.json({
    ok: true,
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

// ── Per-Profile Background Photo Storage & RBAC Endpoints ───────────────────
const PROFILE_BG_DIR = path.resolve(process.cwd(), 'data', 'profile-backgrounds');
const MAX_PROFILE_BG_BYTES = 3 * 1024 * 1024; // 3 MB

function safeProfileBgKey(profileId: string): string {
  return `bg-${profileId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

async function removeProfileBackgroundFiles(profileId: string): Promise<void> {
  const prefix = safeProfileBgKey(profileId);
  for (const ext of ['jpg', 'png', 'webp']) {
    const filePath = path.join(PROFILE_BG_DIR, `${prefix}.${ext}`);
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // ignore missing file
    }
  }
}

function detectImageExtension(mime: string, buf: Buffer): { ext: 'jpg' | 'png' | 'webp'; contentType: string } | null {
  if (
    (mime === 'image/jpeg' || mime === 'image/jpg') &&
    buf.length >= 3 &&
    buf[0] === 0xff &&
    buf[1] === 0xd8 &&
    buf[2] === 0xff
  ) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (
    mime === 'image/png' &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (
    mime === 'image/webp' &&
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
}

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
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
  const actorIsGodAdmin =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.permissions.canAccessAdmin));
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
  await removeProfileAvatarFiles(id);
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
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Updated background photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id/background', async (req, res) => {
  const { id } = req.params;
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
  const actorIsGodAdmin =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.permissions.canAccessAdmin));
  const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
  if (!actorIsGodAdmin && !actorIsSelf) {
    res.status(403).json({
      ok: false,
      error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Hintergrundfoto entfernen.',
    });
    return;
  }

  await removeProfileBackgroundFiles(id);
  await removeProfileAvatarFiles(id);
  const updated = normalizeProfile({
    ...target,
    backgroundImageUrl: undefined,
    updatedAt: new Date().toISOString(),
  });
  const persistedProfiles = await saveProfilesStore(
    existing.map((p) => (p.id === id ? updated : p))
  );
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Removed background photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

// ── Per-Profile Circular Avatar Photo Storage & RBAC Endpoints ──────────────
const PROFILE_AVATAR_DIR = path.resolve(process.cwd(), 'data', 'profile-avatars');

function safeProfileAvatarKey(profileId: string): string {
  return `avatar-${profileId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
}

async function removeProfileAvatarFiles(profileId: string): Promise<void> {
  const prefix = safeProfileAvatarKey(profileId);
  for (const ext of ['jpg', 'png', 'webp']) {
    const filePath = path.join(PROFILE_AVATAR_DIR, `${prefix}.${ext}`);
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // ignore missing file
    }
  }
}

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
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
  const actorIsGodAdmin =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.permissions.canAccessAdmin));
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
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Updated circular avatar photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.delete('/api/profiles/:id/avatar', async (req, res) => {
  const { id } = req.params;
  const existing = currentHubData.familyProfiles ?? [];
  const target = existing.find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }

  const session = extractRequestSession(req, existing, !isAdminSessionExpired());
  const actorIsGodAdmin =
    session.isAdmin ||
    Boolean(session.profile && (session.profile.role === 'admin' || session.profile.permissions.canAccessAdmin));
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
  currentHubData = await saveHubData({
    ...currentHubData,
    familyProfiles: persistedProfiles,
  });

  logEvent('info', 'profiles', `Removed circular avatar photo for profile "${updated.displayName}"`);
  res.json({
    ok: true,
    profile: sanitizeProfileForClient(updated),
    profiles: (currentHubData.familyProfiles ?? []).map(sanitizeProfileForClient),
  });
});

app.post('/api/profiles/:id/verify-pin', (req, res) => {
  const { id } = req.params;
  const { pin } = (req.body ?? {}) as { pin?: string };
  const target = (currentHubData.familyProfiles ?? []).find((p) => p.id === id);
  if (!target) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }
  if (!target.pinHash) {
    res.json({ ok: true });
    return;
  }
  const valid = verifyProfilePin(String(pin ?? '').trim(), target.pinHash);
  if (!valid) {
    res.status(401).json({ ok: false, error: 'Invalid 4-digit PIN.' });
    return;
  }
  res.json({ ok: true });
});

// ── Chefkoch & Bring! Shopping Sync ──────────────────────────────────────────
app.get('/api/recipes/chefkoch/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const result = await searchChefkochRecipes(q);
  res.json(result);
});

app.post('/api/recipes/chefkoch/import', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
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
    const profiles = currentHubData.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);

    const importedUrl = (result.recipe.url ?? '').trim();
    const existingMatch = currentRecipes.find(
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
      ? currentRecipes.map((r) => (r.id === existingMatch.id ? savedRecord : r))
      : [savedRecord, ...currentRecipes];

    currentRecipes = await saveRecipesStore(nextList);
    currentHubData = await saveHubData({
      ...currentHubData,
      savedRecipes: currentRecipes,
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
      recipes: currentRecipes,
    });
    return;
  }

  res.json(result);
});

app.post('/api/bring/lists', async (req, res) => {
  const { email, password, accessToken, refreshToken, userUuid } = (req.body ?? {}) as {
    email?: string;
    password?: string;
    accessToken?: string;
    refreshToken?: string;
    userUuid?: string;
  };
  const result = await listBringLists({
    email: email ?? currentSettings.bring.email,
    password: password ?? currentSettings.bring.password,
    accessToken: accessToken ?? currentSettings.bring.accessToken,
    refreshToken: refreshToken ?? currentSettings.bring.refreshToken,
    userUuid: userUuid ?? currentSettings.bring.userUuid,
  });
  if (
    result.ok &&
    result.auth &&
    (result.auth.access_token !== currentSettings.bring.accessToken ||
      (result.auth.refresh_token && result.auth.refresh_token !== currentSettings.bring.refreshToken))
  ) {
    currentSettings = await saveSettings({
      ...currentSettings,
      bring: {
        ...currentSettings.bring,
        accessToken: result.auth.access_token,
        refreshToken: result.auth.refresh_token || currentSettings.bring.refreshToken,
        userUuid: result.auth.uuid || currentSettings.bring.userUuid,
      },
    });
  }
  res.json({ ok: result.ok, lists: result.lists, error: result.error });
});

app.post('/api/bring/connect', async (req, res) => {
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
    email: body.email?.trim() || currentSettings.bring.email,
    password: body.password ?? (body.accessToken ? '' : currentSettings.bring.password),
    accessToken: body.accessToken?.trim() || (body.password ? '' : currentSettings.bring.accessToken),
    refreshToken: body.refreshToken?.trim() || (body.password ? '' : currentSettings.bring.refreshToken),
    userUuid: body.userUuid?.trim() || (body.password ? '' : currentSettings.bring.userUuid),
  };

  const result = await listBringLists(creds);
  if (!result.ok || !result.auth) {
    res.json({ ok: false, lists: [], error: result.error || 'Bring! Anmeldung fehlgeschlagen.' });
    return;
  }

  const pickedList =
    result.lists.find((l) => l.listUuid === body.listUuid) ??
    result.lists.find((l) => l.listUuid === currentSettings.bring.listUuid) ??
    result.lists[0];

  const nextBring = {
    ...currentSettings.bring,
    enabled: true,
    authProvider: body.authProvider ?? currentSettings.bring.authProvider ?? 'email',
    email: body.email?.trim() || result.auth.email || currentSettings.bring.email || '',
    password: body.password !== undefined ? body.password : creds.password || '',
    accessToken: result.auth.access_token,
    refreshToken: result.auth.refresh_token || creds.refreshToken || '',
    userUuid: result.auth.uuid,
    listUuid: pickedList?.listUuid ?? body.listUuid ?? result.auth.bringListUUID ?? '',
    listName: pickedList?.name ?? body.listName ?? '',
  };

  currentSettings = await saveSettings({ ...currentSettings, bring: nextBring });
  logEvent('info', 'bring', `Connected Bring! (${nextBring.authProvider}) -> list "${nextBring.listName || nextBring.listUuid}"`);
  res.json({ ok: true, lists: result.lists, bring: currentSettings.bring });
});

app.post('/api/bring/disconnect', async (_req, res) => {
  currentSettings = await saveSettings({
    ...currentSettings,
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
  res.json({ ok: true, bring: currentSettings.bring });
});

app.post('/api/bring/pull', async (req, res) => {
  const { listUuid } = (req.body ?? {}) as { listUuid?: string };
  const cfg = {
    ...currentSettings.bring,
    listUuid: listUuid || currentSettings.bring.listUuid,
  };
  const result = await fetchBringListItems(cfg);
  if (result.ok && result.auth && result.auth.access_token !== currentSettings.bring.accessToken) {
    currentSettings = await saveSettings({
      ...currentSettings,
      bring: {
        ...currentSettings.bring,
        accessToken: result.auth.access_token,
        refreshToken: result.auth.refresh_token || currentSettings.bring.refreshToken,
        userUuid: result.auth.uuid,
      },
    });
  }
  res.json({
    ok: result.ok,
    purchase: result.purchase,
    recently: result.recently,
    listUuid: result.listUuid,
    error: result.error,
  });
});

let bringReconcileInFlight = false;

function isBringConfiguredForAutoSync(): boolean {
  const b = currentSettings.bring;
  if (!b?.enabled) return false;
  return Boolean(
    b.accessToken?.trim() ||
      b.refreshToken?.trim() ||
      (b.email?.trim() && b.password?.trim())
  );
}

async function runBringAutoReconcile(overrideListUuid?: string): Promise<{
  ok: boolean;
  changed: boolean;
  removedCount: number;
  pulledCount: number;
  pushedCount: number;
  bookedCount: number;
  shoppingList: typeof currentHubData.shoppingList;
  inventory: NonNullable<typeof currentHubData.inventory>;
  error?: string;
}> {
  if (bringReconcileInFlight) {
    return {
      ok: true,
      changed: false,
      removedCount: 0,
      pulledCount: 0,
      pushedCount: 0,
      bookedCount: 0,
      shoppingList: currentHubData.shoppingList,
      inventory: currentHubData.inventory ?? [],
    };
  }
  if (!overrideListUuid && !isBringConfiguredForAutoSync()) {
    return {
      ok: false,
      changed: false,
      removedCount: 0,
      pulledCount: 0,
      pushedCount: 0,
      bookedCount: 0,
      shoppingList: currentHubData.shoppingList,
      inventory: currentHubData.inventory ?? [],
      error: 'Bring! ist nicht verbunden.',
    };
  }

  bringReconcileInFlight = true;
  try {
    const cfg = {
      ...currentSettings.bring,
      listUuid: overrideListUuid || currentSettings.bring.listUuid,
    };
    const result = await reconcileBringWithShoppingList(
      cfg,
      currentHubData.shoppingList ?? [],
      currentHubData.inventory ?? []
    );
    if (result.ok && result.auth && result.auth.access_token !== currentSettings.bring.accessToken) {
      currentSettings = await saveSettings({
        ...currentSettings,
        bring: {
          ...currentSettings.bring,
          accessToken: result.auth.access_token,
          refreshToken: result.auth.refresh_token || currentSettings.bring.refreshToken,
          userUuid: result.auth.uuid,
          listUuid: result.listUuid || currentSettings.bring.listUuid,
        },
      });
    }
    if (result.ok && result.changed) {
      currentHubData = await saveHubData({
        ...currentHubData,
        shoppingList: result.nextList,
        inventory: result.nextInventory,
      });
      // Auto-learn any new Bring! / OneHome shopping products into `data/productCatalog.json`
      const learned = learnProductsIntoCatalog(
        currentProductCatalog,
        result.nextList.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          category: item.category,
          createdByProfileId: item.createdByProfileId,
          createdByName: item.createdByName,
        }))
      );
      if (learned.addedCount > 0) {
        currentProductCatalog = await saveProductCatalogStore(learned.nextCatalog);
      }
      // Book newly completed Bring! / OneHome purchases into persistent `data/inventory.json` using catalog master data
      if (result.bookedCount > 0) {
        const newlyBooked = result.nextInventory.slice(0, result.bookedCount);
        const booked = bookPurchasesIntoPantry(
          currentInventory,
          newlyBooked.map((b) => ({
            name: b.name,
            quantity: b.quantity,
            createdByName: b.purchasedByName || (b.source === 'bring' ? 'Bring!' : undefined),
          })),
          currentProductCatalog
        );
        currentInventory = await saveInventoryStore(booked.nextItems);
      }
      logEvent(
        'info',
        'bring',
        `Bring! sync reconciled: -${result.removedCount} completed (+${result.bookedCount} stock), +${result.pulledCount} pulled, ^${result.pushedCount} pushed`
      );
    }
    return {
      ok: result.ok,
      changed: result.changed,
      removedCount: result.removedCount,
      pulledCount: result.pulledCount,
      pushedCount: result.pushedCount,
      bookedCount: result.bookedCount,
      shoppingList: currentHubData.shoppingList,
      inventory: currentHubData.inventory ?? [],
      error: result.error,
    };
  } finally {
    bringReconcileInFlight = false;
  }
}

app.post('/api/bring/reconcile', async (req, res) => {
  const { listUuid } = (req.body ?? {}) as { listUuid?: string };
  const result = await runBringAutoReconcile(listUuid);
  res.json({ ...result, pantry: currentInventory });
});

// ── Household Pantry / Inventory API (`data/inventory.json`, 3-role protected, Guest denied) ──

function requireInventoryAccess(req: express.Request, res: express.Response) {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.inventory) {
    res.status(403).json({ ok: false, error: 'Forbidden: no access to household inventory.' });
    return null;
  }
  return session;
}

app.get('/api/inventory', (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  res.json({ ok: true, items: currentInventory });
});

app.post('/api/inventory', async (req, res) => {
  const session = requireInventoryAccess(req, res);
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
  currentInventory = await saveInventoryStore([item, ...currentInventory]);
  res.status(201).json({ ok: true, item, items: currentInventory });
});

app.put('/api/inventory/:id', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const { id } = req.params;
  const target = currentInventory.find((x) => x.id === id);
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
  currentInventory = await saveInventoryStore(
    currentInventory.map((x) => (x.id === id ? updated : x))
  );
  res.json({ ok: true, item: updated, items: currentInventory });
});

app.delete('/api/inventory/:id', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const { id } = req.params;
  currentInventory = await saveInventoryStore(currentInventory.filter((x) => x.id !== id));
  res.json({ ok: true, items: currentInventory });
});

app.post('/api/inventory/import-basics', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const { nextItems, addedCount } = importKitchenBasicsIntoPantry(
    currentInventory,
    creatorName,
    session.profile?.id
  );
  currentInventory = await saveInventoryStore(nextItems);
  // Also populate self-learning Product Catalog with Kitchen Basics
  const learned = learnProductsIntoCatalog(
    currentProductCatalog,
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
    currentProductCatalog = await saveProductCatalogStore(learned.nextCatalog);
  }
  res.json({ ok: true, addedCount, items: currentInventory, catalog: currentProductCatalog });
});

app.post('/api/inventory/book', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const body = (req.body ?? {}) as {
    items?: Array<{ name: string; quantity?: string }>;
  };
  const list = Array.isArray(body.items) ? body.items : [];
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const learned = learnProductsIntoCatalog(
    currentProductCatalog,
    list.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    }))
  );
  if (learned.addedCount > 0) {
    currentProductCatalog = await saveProductCatalogStore(learned.nextCatalog);
  }
  const { nextItems, bookedCount } = bookPurchasesIntoPantry(
    currentInventory,
    list.map((i) => ({
      name: i.name,
      quantity: i.quantity,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
    })),
    currentProductCatalog
  );
  currentInventory = await saveInventoryStore(nextItems);
  res.json({ ok: true, bookedCount, items: currentInventory });
});

// ── Self-Learning Shopping Product Catalog API (`data/productCatalog.json`) ──

app.get('/api/catalog', (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.shopping && !eff.visible.inventory) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  res.json({ ok: true, entries: currentProductCatalog });
});

app.post('/api/catalog', async (req, res) => {
  const session = requireInventoryAccess(req, res);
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
  const exists = currentProductCatalog.find((e) => e.normalizedKey === created.normalizedKey);
  const nextList = exists
    ? currentProductCatalog.map((e) => (e.id === exists.id ? { ...created, id: exists.id } : e))
    : [created, ...currentProductCatalog];
  currentProductCatalog = await saveProductCatalogStore(nextList);
  res.status(201).json({ ok: true, entry: created, entries: currentProductCatalog });
});

app.put('/api/catalog/:id', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const { id } = req.params;
  const target = currentProductCatalog.find((e) => e.id === id);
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
  currentProductCatalog = await saveProductCatalogStore(
    currentProductCatalog.map((e) => (e.id === id ? updated : e))
  );
  res.json({ ok: true, entry: updated, entries: currentProductCatalog });
});

app.delete('/api/catalog/:id', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const { id } = req.params;
  currentProductCatalog = await saveProductCatalogStore(
    currentProductCatalog.filter((e) => e.id !== id)
  );
  res.json({ ok: true, entries: currentProductCatalog });
});

app.post('/api/inventory/consume-recipe', async (req, res) => {
  const session = requireInventoryAccess(req, res);
  if (!session) return;
  const body = (req.body ?? {}) as {
    ingredients?: string[];
    portionFactor?: number;
  };
  const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
  const portionFactor = Number(body.portionFactor ?? 1);
  const { nextItems, deductedCount, deductedDetails } = deductRecipeIngredientsFromPantry(
    currentInventory,
    ingredients,
    portionFactor,
    currentProductCatalog
  );
  currentInventory = await saveInventoryStore(nextItems);
  res.json({ ok: true, deductedCount, deductedDetails, items: currentInventory });
});

// Live recipe list from `data/recipes.json` with automatic Pantry stock evaluation (`complete` | `partial` | `missing`)
app.get('/api/recipes', (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  const recipes = currentRecipes.map((rec) => {
    const match = evaluateRecipeAgainstPantry(rec.ingredients ?? [], currentInventory, 1);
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

// Create local recipe in `data/recipes.json`
app.post('/api/recipes', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  const body = (req.body ?? {}) as Partial<import('../shared/types.js').MealRecipe>;
  const title = String(body.title ?? '').trim();
  if (!title) {
    res.status(400).json({ ok: false, error: 'Recipe title is required.' });
    return;
  }
  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const created = cleanRecipeRecord({
    ...body,
    title,
    createdByProfileId: session.profile?.id,
    createdByName: creatorName,
  });
  currentRecipes = await saveRecipesStore([created, ...currentRecipes]);
  currentHubData = await saveHubData({ ...currentHubData, savedRecipes: currentRecipes });
  res.status(201).json({ ok: true, recipe: created, recipes: currentRecipes });
});

// Persistent Recipe Edit (`PUT /api/recipes/:id`) in `data/recipes.json` with normalizedKey recalculation & mealCalendar sync
app.put('/api/recipes/:id', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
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

  const prevRecipe = currentRecipes.find((r) => r.id === id);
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
    ? currentRecipes.map((r) => (r.id === id ? updatedRecipe : r))
    : [updatedRecipe, ...currentRecipes];

  // Also synchronize any embedded copy of this recipe in `mealCalendar` so removed ingredients never reappear
  const nextMealCalendar: NonNullable<HubData['mealCalendar']> = {};
  for (const [dateKey, entry] of Object.entries(currentHubData.mealCalendar ?? {})) {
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

  currentRecipes = await saveRecipesStore(nextSavedRecipes);
  currentHubData = await saveHubData({
    ...currentHubData,
    savedRecipes: currentRecipes,
    mealCalendar: nextMealCalendar,
  });

  res.json({
    ok: true,
    recipe: updatedRecipe,
    recipes: currentRecipes,
    mealCalendar: currentHubData.mealCalendar,
  });
});

// Persistent Recipe Delete (`DELETE /api/recipes/:id`) from `data/recipes.json`
app.delete('/api/recipes/:id', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return;
  }
  const { id } = req.params;
  currentRecipes = await saveRecipesStore(currentRecipes.filter((r) => r.id !== id));
  currentHubData = await saveHubData({
    ...currentHubData,
    savedRecipes: currentRecipes,
  });
  res.json({ ok: true, recipes: currentRecipes });
});

// Transfer ONLY missing recipe ingredient differences to OneHome shopping list + Product Catalog + Bring!
app.post('/api/shopping-list/from-recipe', async (req, res) => {
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.shopping) {
    res.status(403).json({ ok: false, error: 'Forbidden.' });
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
    : evaluateRecipeAgainstPantry(ingredients, currentInventory, portionFactor).missingIngredients;

  if (targetList.length === 0) {
    res.json({
      ok: true,
      addedCount: 0,
      shoppingList: currentHubData.shoppingList,
    });
    return;
  }

  const creatorName =
    session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
  const existingOpen = new Set(
    (currentHubData.shoppingList ?? [])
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
    currentHubData = await saveHubData({
      ...currentHubData,
      shoppingList: [...(currentHubData.shoppingList ?? []), ...additions],
    });
    // Learn unknown products into Product Catalog
    const learned = learnProductsIntoCatalog(
      currentProductCatalog,
      additions.map((a) => ({
        name: a.name,
        quantity: a.quantity,
        category: a.category,
        createdByProfileId: a.createdByProfileId,
        createdByName: a.createdByName,
      }))
    );
    if (learned.addedCount > 0) {
      currentProductCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
    // If Bring! is connected, trigger immediate background push/reconcile
    if (isBringConfiguredForAutoSync()) {
      void runBringAutoReconcile();
    }
  }

  res.json({
    ok: true,
    addedCount: additions.length,
    shoppingList: currentHubData.shoppingList,
  });
});

app.post('/api/bring/sync', async (req, res) => {
  const { items, listUuid } = (req.body ?? {}) as {
    items?: Array<{ name: string; quantity?: string }>;
    listUuid?: string;
  };
  const cfg = {
    ...currentSettings.bring,
    listUuid: listUuid || currentSettings.bring.listUuid,
  };
  const result = await sendItemsToBring(cfg, Array.isArray(items) ? items : []);
  if (result.ok && result.auth && result.auth.access_token !== currentSettings.bring.accessToken) {
    currentSettings = await saveSettings({
      ...currentSettings,
      bring: {
        ...currentSettings.bring,
        accessToken: result.auth.access_token,
        refreshToken: result.auth.refresh_token || currentSettings.bring.refreshToken,
        userUuid: result.auth.uuid,
      },
    });
  }
  res.json({
    ok: result.ok,
    sentCount: result.sentCount,
    listUuid: result.listUuid,
    error: result.error,
  });
});

function hashAdminPassword(password: string): string {
  return crypto.createHash('sha256').update(`np-admin-v1:${password}`).digest('hex');
}

function verifyAdminPassword(password: string): boolean {
  const storedHash = currentSettings.dashboardPrefs.adminPasswordHash;
  if (storedHash) {
    const candidate = hashAdminPassword(password);
    try {
      return crypto.timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(candidate, 'hex'));
    } catch {
      return storedHash === candidate;
    }
  }
  const legacyPin = currentSettings.dashboardPrefs.adminPin;
  if (legacyPin) {
    return password === legacyPin;
  }
  return false;
}

function hasAdminPassword(): boolean {
  return Boolean(currentSettings.dashboardPrefs.adminPasswordHash || currentSettings.dashboardPrefs.adminPin);
}

let adminSessionLastActivityMs = 0;

function getAdminAutoLogoutMinutes(): number {
  const raw = currentSettings.dashboardPrefs?.adminAutoLogoutMinutes;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  return 60;
}

function isAdminSessionExpired(): boolean {
  if (!adminSessionLastActivityMs) return false;
  const mins = getAdminAutoLogoutMinutes();
  if (mins <= 0) return false;
  return Date.now() - adminSessionLastActivityMs > mins * 60_000;
}

app.get('/api/admin/auth/status', (_req, res) => {
  res.json({
    configured: hasAdminPassword(),
    autoLogoutMinutes: getAdminAutoLogoutMinutes(),
    sessionExpired: isAdminSessionExpired(),
  });
});

app.post('/api/admin/auth/heartbeat', (_req, res) => {
  if (isAdminSessionExpired()) {
    adminSessionLastActivityMs = 0;
    res.json({ ok: false, expired: true, timeoutMinutes: getAdminAutoLogoutMinutes() });
    return;
  }
  if (adminSessionLastActivityMs > 0) {
    adminSessionLastActivityMs = Date.now();
  }
  res.json({ ok: true, expired: false, timeoutMinutes: getAdminAutoLogoutMinutes() });
});

app.get('/api/session', (req, res) => {
  const expired = isAdminSessionExpired();
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !expired);
  res.json({
    ok: true,
    profileId: session.profileId ?? '',
    isAdmin: session.isAdmin,
    expired,
    timeoutMinutes: getAdminAutoLogoutMinutes(),
  });
});

app.post('/api/session/profile', (req, res) => {
  const { profileId } = (req.body ?? {}) as { profileId?: string };
  const cleanId = typeof profileId === 'string' ? profileId.trim() : '';
  const profile = cleanId
    ? (currentHubData.familyProfiles ?? []).find((p) => p.id === cleanId) ?? null
    : null;
  if (cleanId && !profile) {
    res.status(404).json({ ok: false, error: 'Profile not found.' });
    return;
  }
  const keepAdmin = Boolean(
    adminSessionLastActivityMs > 0 &&
      !isAdminSessionExpired() &&
      (!profile || profile.permissions.canAccessAdmin)
  );
  if (!keepAdmin) adminSessionLastActivityMs = 0;
  setSessionCookies(res, cleanId, keepAdmin, HTTPS_ENABLED || req.secure);
  res.json({ ok: true, profileId: cleanId, isAdmin: keepAdmin });
});

app.post('/api/admin/auth/logout', (req, res) => {
  adminSessionLastActivityMs = 0;
  setSessionCookies(res, '', false, HTTPS_ENABLED || req.secure);
  res.json({ ok: true });
});

app.post('/api/admin/auth/unlock', async (req, res) => {
  const { password } = (req.body ?? {}) as { password?: string };
  const pwd = typeof password === 'string' ? password : '';

  if (!hasAdminPassword()) {
    if (pwd.trim().length < 4) {
      res.status(400).json({ ok: false, error: 'Password must be at least 4 characters.' });
      return;
    }
    currentSettings = await saveSettings({
      ...currentSettings,
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        adminPasswordHash: hashAdminPassword(pwd),
        adminPin: '',
      },
    });
    adminSessionLastActivityMs = Date.now();
    logEvent('info', 'admin', 'Initial admin password configured');
    res.json({ ok: true, configured: true });
    return;
  }

  if (!verifyAdminPassword(pwd)) {
    logEvent('warn', 'admin', 'Failed admin unlock attempt');
    res.status(401).json({ ok: false, error: 'Invalid admin password.' });
    return;
  }

  // Migrate legacy PIN to SHA-256 hash automatically
  if (!currentSettings.dashboardPrefs.adminPasswordHash && currentSettings.dashboardPrefs.adminPin) {
    currentSettings = await saveSettings({
      ...currentSettings,
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        adminPasswordHash: hashAdminPassword(pwd),
        adminPin: '',
      },
    });
  }

  adminSessionLastActivityMs = Date.now();
  setSessionCookies(res, '', true, HTTPS_ENABLED || req.secure);
  res.json({ ok: true, configured: true });
});

app.post('/api/admin/auth/password', async (req, res) => {
  const { currentPassword, newPassword } = (req.body ?? {}) as {
    currentPassword?: string;
    newPassword?: string;
  };
  const nextPwd = typeof newPassword === 'string' ? newPassword : '';
  if (nextPwd.trim().length < 4) {
    res.status(400).json({ ok: false, error: 'New password must be at least 4 characters.' });
    return;
  }
  if (hasAdminPassword() && !verifyAdminPassword(typeof currentPassword === 'string' ? currentPassword : '')) {
    res.status(401).json({ ok: false, error: 'Current password is incorrect.' });
    return;
  }
  currentSettings = await saveSettings({
    ...currentSettings,
    dashboardPrefs: {
      ...currentSettings.dashboardPrefs,
      adminPasswordHash: hashAdminPassword(nextPwd),
      adminPin: '',
    },
  });
  logEvent('info', 'admin', 'Admin password updated');
  res.json({ ok: true });
});

app.get('/api/admin/logs', (_req, res) => {
  res.json({ logs: getLogs() });
});

app.delete('/api/admin/logs', (_req, res) => {
  clearLogs();
  logEvent('info', 'admin', 'Debug logs cleared');
  res.json({ ok: true, logs: getLogs() });
});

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
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  // Strictly resolve ONLY from the authenticated/active session profile (never fall back to admin/default/other profile!)
  const profile = session.profile;

  // App credentials (clientId / clientSecret) are ALWAYS read from central system settings
  const centralClientId = (currentSettings.spotify.clientId || '').trim();
  const centralClientSecret = (currentSettings.spotify.clientSecret || '').trim();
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
  const existing = currentHubData.familyProfiles ?? [];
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
  currentHubData = await saveHubData({
    ...currentHubData,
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
  const state = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  pendingSpotifyOAuth.set(state, {
    profileId: resolved.profile?.id,
    clientId,
    clientSecret,
    redirectUri: resolvedRedirectUri,
    createdAt: Date.now(),
  });
  const authUrl = buildSpotifyAuthUrl({
    clientId,
    redirectUri: resolvedRedirectUri,
    state,
    showDialog: true,
  });
  res.json({ ok: true, authUrl, state, redirectUri: resolvedRedirectUri });
});

app.get(['/api/spotify/callback', '/api/spotify/oauth/callback'], async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  const renderPopup = (payload: Record<string, unknown>) => {
    const json = JSON.stringify({ type: 'np-spotify-oauth', ...payload });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Spotify-Bibliothek freigegeben' : 'Spotify-Autorisierung fehlgeschlagen'}</h3>
      <p>${payload.ok ? 'Du kannst dieses Fenster schließen oder wirst automatisch zurückgeleitet.' : String(payload.error || 'Error')}</p>
      <script>
        if (window.opener) {
          window.opener.postMessage(${json}, '*');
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
  const pending = pendingSpotifyOAuth.get(state);
  pendingSpotifyOAuth.delete(state);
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
    const existingProfile = (currentHubData.familyProfiles ?? []).find(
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

  renderPopup({ ...exchanged, profileId: pending.profileId });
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

app.post('/api/youtube/disconnect', async (_req, res) => {
  currentSettings = await saveSettings({
    ...currentSettings,
    youtube: {
      ...currentSettings.youtube,
      accessToken: undefined,
      refreshToken: undefined,
      tokenExpiry: undefined,
      channelTitle: undefined,
    },
  });
  res.json({ ok: true });
});

// ── YouTube OAuth & Personal Library ─────────────────────────────────────────
const pendingYouTubeOAuth = new Map<
  string,
  { clientId: string; clientSecret: string; redirectUri: string; createdAt: number }
>();

app.post('/api/youtube/auth-url', (req, res) => {
  const body = (req.body ?? {}) as {
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  };
  // Automatically reuse existing Google Calendar OAuth app credentials if user didn't re-enter them
  const existingGoogleCal = currentSettings.calendars.find((c) => c.clientId && c.clientSecret);
  const clientId = (body.clientId || currentSettings.youtube.clientId || existingGoogleCal?.clientId || '').trim();
  const clientSecret = (body.clientSecret || currentSettings.youtube.clientSecret || existingGoogleCal?.clientSecret || '').trim();
  const redirectUri = (body.redirectUri || '').trim();

  if (!clientId || !clientSecret || !redirectUri) {
    res.status(400).json({
      ok: false,
      error: 'Google OAuth Client ID und Client Secret werden für den YouTube-Bibliothekszugriff benötigt.',
    });
    return;
  }

  const state = `yt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  pendingYouTubeOAuth.set(state, { clientId, clientSecret, redirectUri, createdAt: Date.now() });
  const authUrl = buildYouTubeAuthUrl({ clientId, redirectUri, state });
  res.json({ ok: true, authUrl, state });
});

app.get('/api/youtube/oauth/callback', async (req, res) => {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const errParam = typeof req.query.error === 'string' ? req.query.error : '';

  const renderPopup = (payload: Record<string, unknown>) => {
    const json = JSON.stringify({ type: 'onehome-youtube-oauth', ...payload });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'YouTube-Konto verbunden' : 'YouTube-Anmeldung fehlgeschlagen'}</h3>
      <p>${payload.ok ? 'Du kannst dieses Fenster schließen.' : String(payload.error || 'Fehler')}</p>
      <script>
        if (window.opener) window.opener.postMessage(${json}, '*');
        setTimeout(() => window.close(), 900);
      </script>
    </body></html>`);
  };

  if (errParam) {
    renderPopup({ ok: false, error: errParam });
    return;
  }
  const pending = pendingYouTubeOAuth.get(state);
  pendingYouTubeOAuth.delete(state);
  if (!pending || !code) {
    renderPopup({ ok: false, error: 'YouTube OAuth Status/Code fehlt oder abgelaufen.' });
    return;
  }

  const exchanged = await exchangeYouTubeCode({
    code,
    clientId: pending.clientId,
    clientSecret: pending.clientSecret,
    redirectUri: pending.redirectUri,
  });

  if (exchanged.ok && exchanged.accessToken) {
    currentSettings = await saveSettings({
      ...currentSettings,
      youtube: {
        enabled: true,
        clientId: pending.clientId,
        clientSecret: pending.clientSecret,
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken ?? currentSettings.youtube.refreshToken,
        tokenExpiry: exchanged.tokenExpiry,
        channelTitle: exchanged.channelTitle,
      },
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        mediaAccounts: {
          ...currentSettings.dashboardPrefs.mediaAccounts,
          youtubeConnected: true,
        },
      },
    });
    logEvent('info', 'youtube', `Linked YouTube account (${exchanged.channelTitle ?? 'user'})`);
  }

  renderPopup({ ...exchanged, settings: currentSettings });
});

app.get('/api/youtube/library', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { response, refreshed } = await fetchYouTubeLibrary(currentSettings.youtube);
  if (refreshed) {
    currentSettings = await saveSettings({
      ...currentSettings,
      youtube: { ...currentSettings.youtube, ...refreshed },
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
  const isolatedPresets = filterMediaPresetsForProfile(currentHubData.mediaPresets, profile);
  const spotifySearchCfg: SpotifySettings = hasUserTokens
    ? config
    : {
        enabled: appConfigured,
        clientId: currentSettings.spotify.clientId,
        clientSecret: currentSettings.spotify.clientSecret,
      };
  const out = await searchAllMedia({
    query: q,
    source,
    spotify: spotifySearchCfg,
    youtube: currentSettings.youtube,
    savedPresets: isolatedPresets,
  });
  res.json(out);
});

app.post('/api/media/resolve', async (req, res) => {
  const { url } = (req.body ?? {}) as { url?: string };
  const meta = await resolveMediaUrlMetadata(url ?? '');
  res.json(meta);
});

app.post('/api/settings/test', async (req, res) => {
  const { target, payload } = req.body as {
    target: 'homeAssistant' | 'hue' | 'boschSmartHome' | 'calendar';
    payload: Record<string, unknown>;
  };

  try {
    if (target === 'homeAssistant') {
      const haUrl = String(payload.url ?? '').replace(/\/+$/, '');
      const token = String(payload.token ?? '');
      if (!haUrl || !token) {
        res.json({ ok: false, message: 'URL and Long-Lived Access Token are required.' });
        return;
      }
      const r = await fetch(`${haUrl}/api/`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      res.json({
        ok: r.ok,
        message: r.ok ? 'Connected to Home Assistant API' : `Home Assistant returned HTTP ${r.status}`,
      });
      return;
    }

    if (target === 'hue') {
      const ip = String(payload.bridgeIp ?? '').trim();
      const key = String(payload.apiKey ?? '').trim();
      if (!ip || !key) {
        res.json({ ok: false, message: 'Bridge IP and API Key are required. Use Discover & Pair to generate one.' });
        return;
      }
      const r = await fetch(`http://${ip}/api/${key}/lights`);
      if (!r.ok) {
        res.json({ ok: false, message: `Hue Bridge returned HTTP ${r.status}` });
        return;
      }
      const body = await r.json();
      if (Array.isArray(body) && body[0]?.error) {
        res.json({ ok: false, message: body[0].error.description || 'Unauthorized Hue API key' });
        return;
      }
      const lightCount = body && typeof body === 'object' ? Object.keys(body).length : 0;
      res.json({
        ok: true,
        message: `Connected to Hue Bridge (${lightCount} lights)`,
      });
      return;
    }

    if (target === 'boschSmartHome') {
      const result = await testBoschConnection({
        controllerIp: String(payload.controllerIp ?? ''),
        clientCertPem: typeof payload.clientCertPem === 'string' ? payload.clientCertPem : undefined,
        clientKeyPem: typeof payload.clientKeyPem === 'string' ? payload.clientKeyPem : undefined,
      });
      res.json(result);
      return;
    }

    if (target === 'calendar') {
      const source = payload as unknown as IntegrationSettings['calendars'][number];
      const result = await syncAllCalendars([{ ...source, enabled: true }]);
      const first = result.updatedSources[0];
      const extras = result.webUntisData[0];
      let okMsg = `Synced ${first?.eventCount ?? 0} events`;
      if (extras) {
        const parts = [`${first?.eventCount ?? 0} Einträge`];
        if (extras.exams.length > 0) parts.push(`${extras.exams.length} Prüfungen`);
        if (extras.homeworks.length > 0) parts.push(`${extras.homeworks.length} HA`);
        if (extras.messages.length > 0) parts.push(`${extras.messages.length} Mitteilungen`);
        if (extras.absences.length > 0) parts.push(`${extras.absences.length} Fehlzeiten`);
        if (extras.classbookEntries.length > 0) parts.push(`${extras.classbookEntries.length} Klassenbuch`);
        okMsg = `Synchronisiert: ${parts.join(' · ')}`;
      }
      res.json({
        ok: !first?.error,
        message: first?.error ? first.error : okMsg,
      });
      return;
    }

    res.status(400).json({ ok: false, message: 'Unknown test target' });
  } catch (err) {
    res.json({ ok: false, message: err instanceof Error ? err.message : 'Connection failed' });
  }
});

function requireAdminProfile(req: express.Request, res: express.Response): boolean {
  if (isAdminSessionExpired()) {
    adminSessionLastActivityMs = 0;
    setSessionCookies(res, '', false, HTTPS_ENABLED || req.secure);
    res.status(401).json({ ok: false, expired: true, error: 'Admin session expired due to inactivity.' });
    return false;
  }
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], true);
  if (session.profile && !session.profile.permissions.canAccessAdmin) {
    res.status(403).json({ ok: false, error: 'Forbidden: insufficient profile permissions.' });
    return false;
  }
  if (adminSessionLastActivityMs > 0) adminSessionLastActivityMs = Date.now();
  return true;
}

app.put('/api/settings', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = req.body as IntegrationSettings;
  currentSettings = await saveSettings({
    ...currentSettings,
    ...body,
    homeAssistant: { ...currentSettings.homeAssistant, ...body.homeAssistant },
    hue: { ...currentSettings.hue, ...body.hue },
    boschSmartHome: { ...currentSettings.boschSmartHome, ...body.boschSmartHome },
    fritzBox: { ...currentSettings.fritzBox, ...body.fritzBox },
    zigbee2mqtt: { ...currentSettings.zigbee2mqtt, ...body.zigbee2mqtt },
    weather: { ...currentSettings.weather, ...body.weather },
    dashboardPrefs: {
      ...currentSettings.dashboardPrefs,
      ...body.dashboardPrefs,
      activeProfileId:
        body.dashboardPrefs && 'activeProfileId' in body.dashboardPrefs
          ? body.dashboardPrefs.activeProfileId ?? ''
          : currentSettings.dashboardPrefs.activeProfileId,
      profileOverviewLayouts: {
        ...(currentSettings.dashboardPrefs.profileOverviewLayouts ?? {}),
        ...(body.dashboardPrefs?.profileOverviewLayouts ?? {}),
      },
      adminPasswordHash: currentSettings.dashboardPrefs.adminPasswordHash,
      mediaAccounts: {
        ...currentSettings.dashboardPrefs.mediaAccounts,
        ...body.dashboardPrefs?.mediaAccounts,
      },
    },
    spotify: { ...currentSettings.spotify, ...body.spotify },
    youtube: { ...currentSettings.youtube, ...body.youtube },
    bring: { ...currentSettings.bring, ...body.bring },
    transitSocial: body.transitSocial
      ? {
          ...(currentSettings.transitSocial ?? {
            enabled: true,
            channels: [],
            filter: { minRelevanceScore: 25, includeKeywords: [], excludeKeywords: [], maxAgeHours: 72 },
          }),
          ...body.transitSocial,
          filter: {
            ...(currentSettings.transitSocial?.filter ?? {
              minRelevanceScore: 25,
              includeKeywords: [],
              excludeKeywords: [],
              maxAgeHours: 72,
            }),
            ...body.transitSocial.filter,
          },
          bvgApi: body.transitSocial.bvgApi
            ? {
                ...(currentSettings.transitSocial?.bvgApi ?? {
                  enabled: true,
                  baseUrl: 'https://v6.bvg.transport.rest',
                  stops: [],
                  durationMinutes: 60,
                }),
                ...body.transitSocial.bvgApi,
              }
            : currentSettings.transitSocial?.bvgApi,
        }
      : currentSettings.transitSocial,
    cameras: body.cameras
      ? {
          ...(currentSettings.cameras ?? { enabled: true, ffmpegPath: '', cameras: [] }),
          ...body.cameras,
          cameras: Array.isArray(body.cameras.cameras)
            ? body.cameras.cameras
            : currentSettings.cameras?.cameras ?? [],
        }
      : currentSettings.cameras,
    automations: body.automations ?? currentSettings.automations,
    trustedMacs: body.trustedMacs ?? currentSettings.trustedMacs,
    deviceOverrides: body.deviceOverrides ?? currentSettings.deviceOverrides ?? {},
  });
  // Immediately reflect enabled/disabled calendar & WebUntis sources in live snapshot
  const prevByCalId = new Map(snapshot.calendarSources.map((s) => [s.id, s]));
  const enabledCalIds = new Set(currentSettings.calendars.filter((c) => c.enabled).map((c) => c.id));
  const nextCalSources = currentSettings.calendars.map((c) => {
    const prev = prevByCalId.get(c.id);
    if (!c.enabled) return { ...c, eventCount: 0 };
    return prev ? { ...prev, ...c } : c;
  });
  const nextBase = {
    ...snapshot,
    calendarSources: nextCalSources,
    calendarEvents: snapshot.calendarEvents.filter((ev) => enabledCalIds.has(ev.sourceId)),
    webUntisData: (snapshot.webUntisData ?? []).filter((d) => enabledCalIds.has(d.sourceId)),
  };
  snapshot = { ...nextBase, stats: computeStats(nextBase) };
  broadcastSnapshot();

  rescheduleAutoScan();
  syncHueLiveMonitor();
  syncMotionDetectors(currentSettings.cameras);
  void performFullRefresh(true);
  res.json({ ok: true, settings: currentSettings });
});

// ── Public Transit Social Feeds (X/Twitter & Instagram, strict ÖPNV filter) ─
app.get('/api/transit', async (req, res) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const cached = await loadTransitCache();
  const isStale = !cached.departures?.length && !cached.alerts.length;
  if (force || isStale) {
    const fresh = await syncTransitSocialFeeds(currentSettings.transitSocial);
    res.json(fresh);
    return;
  }
  res.json(cached);
});

app.get('/api/transit/stops', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const stops = await searchBvgStops(q, currentSettings.transitSocial?.bvgApi?.baseUrl);
  res.json({ ok: true, stops });
});

app.get('/api/transit/stop-departures', async (req, res) => {
  const stopId = typeof req.query.stopId === 'string' ? req.query.stopId.trim() : '';
  const stopName = typeof req.query.stopName === 'string' ? req.query.stopName.trim() : stopId;
  if (!stopId) {
    res.json({ ok: true, departures: [] });
    return;
  }
  const departures = await fetchStopDepartures(
    { id: stopId, name: stopName },
    currentSettings.transitSocial?.bvgApi?.baseUrl,
    currentSettings.transitSocial?.bvgApi?.durationMinutes ?? 60
  );
  res.json({ ok: true, departures });
});

app.post('/api/transit/refresh', async (_req, res) => {
  const fresh = await syncTransitSocialFeeds(currentSettings.transitSocial);
  logEvent(
    'info',
    'transit',
    `Transit social sync: ${fresh.stats.relevantCount} relevant alerts (${fresh.stats.filteredOutCount} filtered out across ${fresh.stats.activeChannels} channels)`
  );
  res.json(fresh);
});

app.get('/api/transit/catalog', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const p = typeof req.query.platform === 'string' ? req.query.platform : 'all';
  const platform =
    p === 'bluesky' || p === 'mastodon' || p === 'x' || p === 'instagram' ? p : 'all';
  res.json({ ok: true, results: searchTransitCatalog(q, platform) });
});

app.post('/api/transit/test-filter', (req, res) => {
  const { text, filter } = (req.body ?? {}) as {
    text?: string;
    filter?: NonNullable<IntegrationSettings['transitSocial']>['filter'];
  };
  const cfg = filter ??
    currentSettings.transitSocial?.filter ?? {
      minRelevanceScore: 25,
      includeKeywords: [],
      excludeKeywords: [],
      maxAgeHours: 72,
    };
  const result = evaluateTransitPost(String(text ?? ''), cfg);
  res.json({ ok: true, result });
});

// ── Admin-Controlled RTSP Cameras (Live MJPEG, Snapshot & Lossless Recording) ─
function extractCameraAuthCtx(
  req: express.Request
): { isAdmin: boolean; profileId?: string; profile?: FamilyProfile | null } {
  const session = extractRequestSession(req, currentHubData.familyProfiles ?? [], !isAdminSessionExpired());
  return { isAdmin: session.isAdmin, profileId: session.profileId, profile: session.profile };
}

app.get('/api/cameras', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const profiles = currentHubData.familyProfiles ?? [];
  const session = extractRequestSession(req, profiles, !isAdminSessionExpired());
  const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
  if (!eff.visible.cameras) {
    res.status(403).json({ ok: false, error: 'Forbidden: no camera access.' });
    return;
  }
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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

  currentSettings = await saveSettings({
    ...currentSettings,
    cameras: {
      ...camSettings,
      cameras: camSettings.cameras.map((c) =>
        c.id === camera.id ? { ...c, motionDetection: nextMotion } : c
      ),
    },
  });

  syncMotionDetectors(currentSettings.cameras);
  logEvent(
    'info',
    'cameras',
    `Motion detection ${nextEnabled ? 'enabled' : 'disabled'} for "${camera.name}"`
  );
  res.json({ ok: true, enabled: nextEnabled, motionDetection: nextMotion });
});

app.get('/api/cameras/:id/motion/snapshots', async (req, res) => {
  const ctx = extractCameraAuthCtx(req);
  const camSettings = currentSettings.cameras;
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
  const camSettings = currentSettings.cameras;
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
  const result = await testCameraConnection(
    String(url ?? ''),
    ffmpegPath ?? currentSettings.cameras?.ffmpegPath
  );
  res.json(result);
});

// ── Safe Same-Window LAN Reverse Proxy (bypasses X-Frame-Options, gzip, WS & LAN self-signed certs) ─
function getAllowedProxyOrigins(): Set<string> {
  const allowed = new Set<string>();
  const rawUrls: string[] = [
    ...snapshot.services.map((s) => s.url),
    ...currentSettings.customServices.map((s) => s.url),
  ];
  if (isHomeAssistantConfigured(currentSettings)) {
    rawUrls.push(currentSettings.homeAssistant.url.trim());
  }
  if (currentSettings.fritzBox?.url) rawUrls.push(currentSettings.fritzBox.url);
  for (const raw of rawUrls) {
    try {
      allowed.add(new URL(raw).origin);
    } catch {
      // ignore invalid url
    }
  }
  return allowed;
}

app.use('/api/lan-proxy/:encodedOrigin', (req, res) => {
  void handleLanProxyRequest(req, res, getAllowedProxyOrigins(), snapshot.devices);
});

// Referer-based fallback for root-relative SPA requests coming from inside a proxied LAN iframe
app.use((req, res, next) => {
  if (req.path.startsWith('/api/lan-proxy/')) return next();
  const refOrigin = extractProxyOriginFromReferer(req.headers.referer);
  if (!refOrigin) return next();
  if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
    res.redirect(307, `/api/lan-proxy/${refOrigin}${req.originalUrl}`);
    return;
  }
  void handleLanProxyRequest(
    req,
    res,
    getAllowedProxyOrigins(),
    snapshot.devices,
    refOrigin,
    req.originalUrl
  );
});

const distDir = path.resolve(process.cwd(), 'dist');
const OFFLINE_PRUNE_THRESHOLD_MS = 14 * 24 * 60 * 60 * 1000;

async function mergeAndTrackDevices(
  discovered: NetworkDevice[],
  activeSubnetCidr?: string
): Promise<NetworkDevice[]> {
  const nowIso = new Date().toISOString();
  const known = { ...(currentHubData.knownDevices ?? {}) };
  const manualList = currentHubData.manualDevices ?? [];
  const ignoredSet = new Set(currentHubData.ignoredDeviceIds ?? []);
  const byIp = new Map<string, NetworkDevice>();
  const activeCidr = parseCidr(activeSubnetCidr);
  let hubDirty = false;

  // Clear legacy deletedDeviceIds so previously deleted active devices are cleanly re-discovered
  const hadLegacyDeleted = (currentHubData.deletedDeviceIds?.length ?? 0) > 0;
  if (hadLegacyDeleted) hubDirty = true;

  for (const dev of discovered) {
    if (activeCidr && !isIpInCidr(dev.ip, activeCidr)) {
      continue;
    }
    const macKey = dev.mac?.toUpperCase();
    if (ignoredSet.has(dev.id) || ignoredSet.has(dev.ip) || (macKey && ignoredSet.has(macKey))) {
      continue;
    }
    byIp.set(dev.ip, { ...dev, status: 'online' });
    const prev = known[dev.ip];
    if (!prev || prev.lastSeen !== dev.lastSeen || prev.hostname !== dev.hostname) {
      known[dev.ip] = {
        id: dev.id,
        ip: dev.ip,
        mac: dev.mac,
        hostname: dev.hostname,
        vendor: dev.vendor,
        category: dev.category,
        lastSeen: dev.lastSeen || nowIso,
      };
      hubDirty = true;
    }
  }

  // Merge manual devices (enrich online ones or include offline ones)
  for (const m of manualList) {
    if (activeCidr && !isIpInCidr(m.ip, activeCidr)) {
      continue;
    }
    const existing = byIp.get(m.ip);
    if (existing) {
      existing.hostname = existing.hostname || m.name;
      existing.category = m.category || existing.category;
      if (!existing.mac && m.mac) existing.mac = m.mac;
    } else {
      byIp.set(m.ip, {
        id: m.id,
        ip: m.ip,
        mac: m.mac,
        hostname: m.name,
        category: m.category,
        status: 'offline',
        openPorts: [],
        discoveryMethods: ['arp'],
        mdnsServices: [],
        lastSeen: m.addedAt,
      });
    }
  }

  // Include previously seen devices as offline until offline threshold expires or user cleans them up
  for (const [ip, rec] of Object.entries(known)) {
    if (activeCidr && !isIpInCidr(ip, activeCidr)) {
      // Purge stale scan entries from other/foreign subnets
      delete known[ip];
      hubDirty = true;
      continue;
    }
    const macKey = rec.mac?.toUpperCase();
    if (
      byIp.has(ip) ||
      ignoredSet.has(rec.id) ||
      ignoredSet.has(ip) ||
      (macKey && ignoredSet.has(macKey))
    ) {
      continue;
    }
    const ageMs = Date.now() - new Date(rec.lastSeen).getTime();
    if (Number.isFinite(ageMs) && ageMs > OFFLINE_PRUNE_THRESHOLD_MS) {
      delete known[ip];
      hubDirty = true;
      continue;
    }
    byIp.set(ip, {
      id: rec.id,
      ip: rec.ip,
      mac: rec.mac,
      hostname: rec.hostname,
      vendor: rec.vendor,
      category: rec.category,
      status: 'offline',
      openPorts: [],
      discoveryMethods: ['arp'],
      mdnsServices: [],
      lastSeen: rec.lastSeen,
    });
  }

  if (hubDirty) {
    currentHubData = await saveHubData({
      ...currentHubData,
      knownDevices: known,
      ...(hadLegacyDeleted ? { deletedDeviceIds: [] } : {}),
    });
  }

  return Array.from(byIp.values()).sort((a, b) => {
    if (a.status !== b.status) return a.status === 'online' ? -1 : 1;
    return a.ip.localeCompare(b.ip, undefined, { numeric: true });
  });
}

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
  const id = `manual-${ip}`;
  const mac = body.mac?.trim() ? body.mac.trim().toUpperCase() : undefined;
  const category = body.category || 'unknown';
  const entry = { id, name, ip, mac, category, addedAt: new Date().toISOString() };

  const nextManual = [
    ...(currentHubData.manualDevices ?? []).filter((d) => d.ip !== ip && d.id !== id),
    entry,
  ];
  const nextIgnored = (currentHubData.ignoredDeviceIds ?? []).filter(
    (x) => x !== id && x !== ip && x !== `dev-${ip}` && (!mac || x !== mac)
  );
  currentHubData = await saveHubData({
    ...currentHubData,
    manualDevices: nextManual,
    deletedDeviceIds: [],
    ignoredDeviceIds: nextIgnored,
  });

  const merged = await mergeAndTrackDevices(
    snapshot.devices.filter((d) => d.status === 'online'),
    snapshot.scan.subnet
  );
  snapshot = { ...snapshot, devices: merged, stats: computeStats({ ...snapshot, devices: merged }) };
  broadcastSnapshot();
  res.json({ ok: true, device: entry, devices: merged });
});

app.delete('/api/devices/:id', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const targetId = decodeURIComponent(req.params.id);
  const existing = snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
  const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
  const macKey = existing?.mac?.toUpperCase();

  // Normal delete removes the device completely (and clears any stale delete/ignore entry)
  // so the next LAN scan will re-discover it cleanly if it is still active on the network.
  const nextManual = (currentHubData.manualDevices ?? []).filter(
    (d) => d.id !== targetId && d.ip !== ipKey
  );
  const nextKnown = { ...(currentHubData.knownDevices ?? {}) };
  delete nextKnown[ipKey];
  const stripKeys = new Set([targetId, ipKey, `dev-${ipKey}`, `manual-${ipKey}`, ...(macKey ? [macKey] : [])]);
  const nextDeleted = (currentHubData.deletedDeviceIds ?? []).filter((x) => !stripKeys.has(x));
  const nextIgnored = (currentHubData.ignoredDeviceIds ?? []).filter((x) => !stripKeys.has(x));

  currentHubData = await saveHubData({
    ...currentHubData,
    manualDevices: nextManual,
    knownDevices: nextKnown,
    deletedDeviceIds: nextDeleted,
    ignoredDeviceIds: nextIgnored,
  });

  const nextDevices = snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
  snapshot = { ...snapshot, devices: nextDevices, stats: computeStats({ ...snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, devices: nextDevices });
});

app.get('/api/devices/ignored', (_req, res) => {
  res.json({ ok: true, ignored: currentHubData.ignoredDeviceIds ?? [] });
});

app.post('/api/devices/:id/ignore', async (req, res) => {
  const targetId = decodeURIComponent(req.params.id);
  const existing = snapshot.devices.find((d) => d.id === targetId || d.ip === targetId);
  const ipKey = existing?.ip || targetId.replace(/^(dev-|manual-)/, '');
  const nextIgnored = Array.from(new Set([...(currentHubData.ignoredDeviceIds ?? []), ipKey]));
  const nextKnown = { ...(currentHubData.knownDevices ?? {}) };
  delete nextKnown[ipKey];

  currentHubData = await saveHubData({
    ...currentHubData,
    knownDevices: nextKnown,
    ignoredDeviceIds: nextIgnored,
  });

  const nextDevices = snapshot.devices.filter((d) => d.id !== targetId && d.ip !== ipKey);
  snapshot = { ...snapshot, devices: nextDevices, stats: computeStats({ ...snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, ignored: nextIgnored, devices: nextDevices });
});

app.post('/api/devices/unignore', async (req, res) => {
  const body = (req.body ?? {}) as { id?: string };
  const nextIgnored = body.id
    ? (currentHubData.ignoredDeviceIds ?? []).filter((x) => x !== body.id)
    : [];
  currentHubData = await saveHubData({
    ...currentHubData,
    ignoredDeviceIds: nextIgnored,
  });
  res.json({ ok: true, ignored: nextIgnored });
});

app.post('/api/devices/cleanup', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const offlineDevices = snapshot.devices.filter((d) => d.status === 'offline');
  const offlineIds = new Set(offlineDevices.map((d) => d.id));
  const offlineIps = new Set(offlineDevices.map((d) => d.ip));

  const nextKnown = { ...(currentHubData.knownDevices ?? {}) };
  for (const ip of offlineIps) delete nextKnown[ip];
  const nextManual = (currentHubData.manualDevices ?? []).filter((d) => !offlineIps.has(d.ip));

  currentHubData = await saveHubData({
    ...currentHubData,
    manualDevices: nextManual,
    knownDevices: nextKnown,
  });

  const nextDevices = snapshot.devices.filter((d) => !offlineIds.has(d.id));
  snapshot = { ...snapshot, devices: nextDevices, stats: computeStats({ ...snapshot, devices: nextDevices }) };
  broadcastSnapshot();
  res.json({ ok: true, removedCount: offlineDevices.length, devices: nextDevices });
});

app.get('/api/cleanup/audit', (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildCleanupAudit(currentSettings, currentHubData, snapshot));
});

app.post('/api/cleanup/purge', async (req, res) => {
  if (!requireAdminProfile(req, res)) return;
  const body = (req.body ?? {}) as { itemIds?: string[]; category?: string };
  const currentAudit = buildCleanupAudit(currentSettings, currentHubData, snapshot);
  const targetIds =
    Array.isArray(body.itemIds) && body.itemIds.length > 0
      ? body.itemIds
      : body.category && body.category !== 'all'
        ? currentAudit.items.filter((it) => it.category === body.category).map((it) => it.id)
        : currentAudit.items.map((it) => it.id);

  const result = applyCleanupPurge({
    itemIds: targetIds,
    settings: currentSettings,
    hub: currentHubData,
    snapshot,
  });

  if (result.settingsChanged) {
    currentSettings = await saveSettings(result.nextSettings);
  }
  if (result.hubChanged) {
    currentHubData = await saveHubData(result.nextHub);
  }
  if (result.snapshotChanged) {
    snapshot = { ...result.nextSnapshot, stats: computeStats(result.nextSnapshot) };
    broadcastSnapshot();
  }

  const nextAudit = buildCleanupAudit(currentSettings, currentHubData, snapshot);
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

// Cookie-based fallback for chained ES module / XHR / iframe requests that miss OneHome's own dist/ files
app.use((req, res, next) => {
  if (req.path === '/' || req.path.startsWith('/api/lan-proxy/')) return next();
  if (req.headers['sec-fetch-dest'] === 'document') return next();
  const cookieOrigin = extractProxyOriginFromCookie(req.headers.cookie);
  if (!cookieOrigin) return next();
  if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'iframe') {
    res.redirect(307, `/api/lan-proxy/${cookieOrigin}${req.originalUrl}`);
    return;
  }
  void handleLanProxyRequest(
    req,
    res,
    getAllowedProxyOrigins(),
    snapshot.devices,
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
  syncMotionDetectors(currentSettings.cameras, (ev) => {
    logEvent(
      'info',
      'cameras',
      `Motion detected on "${ev.cameraName}" (${ev.scorePct}%) -> saved ${ev.fileName}`
    );
  });
  void performFullRefresh();
  // Periodic flag-based Bring! shopping list sync (every 60 seconds) — removes completed items & books into inventory
  setTimeout(() => {
    if (isBringConfiguredForAutoSync()) {
      void runBringAutoReconcile();
    }
  }, 15_000);
  setInterval(() => {
    if (isBringConfiguredForAutoSync()) {
      void runBringAutoReconcile();
    }
  }, 60_000);
});

httpServer.on('upgrade', (req, socket, head) => {
  const urlStr = req.url ?? '';
  if (
    urlStr.startsWith('/api/lan-proxy/') ||
    extractProxyOriginFromReferer(req.headers.referer) ||
    extractProxyOriginFromCookie(req.headers.cookie)
  ) {
    void handleLanProxyUpgrade(req, socket, head, getAllowedProxyOrigins(), snapshot.devices);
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
